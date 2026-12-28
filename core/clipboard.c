/* Clipboard channel. Only passes offers, requests and data along; formats are converted in
 * src/clipboard.ts. Runs on the protocol thread. */
#include <stdlib.h>
#include <string.h>
#include <freerdp/client/cliprdr.h>
#include "clipboard.h"

static CliprdrClientContext* g_clip;
static BOOL g_ready; /* the server accepts offers */
static int g_offer; /* what the browser's clipboard holds, a mask of 1 << enum ClipKind */

static UINT send_offer(void)
{
	CLIPRDR_FORMAT formats[CLIP_KINDS + 1];
	UINT32 n = 0;
	if (g_offer & 1 << CLIP_TEXT)
		formats[n++] = (CLIPRDR_FORMAT){ CF_UNICODETEXT, NULL };
	if (g_offer & 1 << CLIP_HTML)
		formats[n++] = (CLIPRDR_FORMAT){ ID_HTML, "HTML Format" };
	if (g_offer & 1 << CLIP_PNG)
		formats[n++] = (CLIPRDR_FORMAT){ ID_PNG, "PNG" };
	if (g_offer & 1 << CLIP_DIB)
		formats[n++] = (CLIPRDR_FORMAT){ CF_DIB, NULL };
	if (g_offer & 1 << CLIP_FILES)
		formats[n++] = (CLIPRDR_FORMAT){ ID_FILES, "FileGroupDescriptorW" };
	const CLIPRDR_FORMAT_LIST list = { .common = { .msgType = CB_FORMAT_LIST },
		                               .numFormats = n,
		                               .formats = formats };
	return g_clip->ClientFormatList(g_clip, &list);
}

static UINT on_ready(CliprdrClientContext* c, const CLIPRDR_MONITOR_READY* ready)
{
	CLIPRDR_GENERAL_CAPABILITY_SET general = { .capabilitySetType = CB_CAPSTYPE_GENERAL,
		                                       .capabilitySetLength = 12,
		                                       .version = CB_CAPS_VERSION_2,
		                                       .generalFlags = CB_USE_LONG_FORMAT_NAMES |
		                                                       CB_STREAM_FILECLIP_ENABLED |
		                                                       CB_FILECLIP_NO_FILE_PATHS |
		                                                       CB_HUGE_FILE_SUPPORT_ENABLED };
	const CLIPRDR_CAPABILITIES caps = { .cCapabilitiesSets = 1,
		                                .capabilitySets = (CLIPRDR_CAPABILITY_SET*)&general };
	const UINT rc = c->ClientCapabilities(c, &caps);
	g_ready = TRUE;
	return rc ? rc : send_offer();
}

static UINT on_capabilities(CliprdrClientContext* c, const CLIPRDR_CAPABILITIES* caps)
{
	return CHANNEL_RC_OK;
}

static UINT on_server_offer(CliprdrClientContext* c, const CLIPRDR_FORMAT_LIST* list)
{
	int id[CLIP_KINDS] = { 0 };
	for (UINT32 i = 0; i < list->numFormats; i++)
	{
		const CLIPRDR_FORMAT* f = &list->formats[i];
		const char* name = f->formatName ? f->formatName : "";
		if (f->formatId == CF_UNICODETEXT)
			id[CLIP_TEXT] = CF_UNICODETEXT;
		else if (f->formatId == CF_DIB)
			id[CLIP_DIB] = CF_DIB;
		else if (strcmp(name, "HTML Format") == 0)
			id[CLIP_HTML] = (int)f->formatId;
		else if (strcmp(name, "PNG") == 0 || strcmp(name, "image/png") == 0)
			id[CLIP_PNG] = (int)f->formatId;
		else if (strcmp(name, "FileGroupDescriptorW") == 0)
			id[CLIP_FILES] = (int)f->formatId;
	}
	const CLIPRDR_FORMAT_LIST_RESPONSE ok = {
		.common = { .msgType = CB_FORMAT_LIST_RESPONSE, .msgFlags = CB_RESPONSE_OK }
	};
	const UINT rc = c->ClientFormatListResponse(c, &ok);
	rd_emit(OP_CLIP_OFFER, id[CLIP_TEXT], id[CLIP_HTML], id[CLIP_PNG], id[CLIP_DIB],
	        id[CLIP_FILES], NULL, 0);
	return rc;
}

static UINT on_offer_response(CliprdrClientContext* c, const CLIPRDR_FORMAT_LIST_RESPONSE* r)
{
	return CHANNEL_RC_OK;
}

static UINT on_server_request(CliprdrClientContext* c, const CLIPRDR_FORMAT_DATA_REQUEST* r)
{
	int kind = -1;
	switch (r->requestedFormatId)
	{
		case CF_UNICODETEXT: kind = CLIP_TEXT; break;
		case ID_HTML: kind = CLIP_HTML; break;
		case ID_PNG: kind = CLIP_PNG; break;
		case CF_DIB: kind = CLIP_DIB; break;
		case ID_FILES: kind = CLIP_FILES; break;
		default: break;
	}
	rd_emit(OP_CLIP_WANTED, kind, 0, 0, 0, 0, NULL, 0); /* always answered with clipboard_answer */
	return CHANNEL_RC_OK;
}

static UINT on_server_data(CliprdrClientContext* c, const CLIPRDR_FORMAT_DATA_RESPONSE* r)
{
	const BOOL ok = (r->common.msgFlags & CB_RESPONSE_OK) != 0;
	const UINT32 n = ok ? r->common.dataLen : 0;
	void* data = n ? malloc(n) : NULL;
	if (data)
		memcpy(data, r->requestedFormatData, n);
	rd_emit(OP_CLIP_DATA, 0, 0, 0, 0, 0, data, data ? (int)n : 0);
	return CHANNEL_RC_OK;
}

static UINT on_file_request(CliprdrClientContext* c, const CLIPRDR_FILE_CONTENTS_REQUEST* r)
{
	FilePiece* p = malloc(sizeof(*p));
	if (!p)
		return CHANNEL_RC_NO_MEMORY;
	*p = (FilePiece){ .stream = (int)r->streamId,
		              .index = (int)r->listIndex,
		              .wants_size = (r->dwFlags & FILECONTENTS_SIZE) != 0,
		              .pos = (int)r->nPositionLow,
		              .pos_high = (int)r->nPositionHigh,
		              .size = (int)r->cbRequested };
	rd_emit(OP_FILE_WANTED, 0, 0, 0, 0, 0, p, sizeof(*p));
	return CHANNEL_RC_OK;
}

static UINT on_file_data(CliprdrClientContext* c, const CLIPRDR_FILE_CONTENTS_RESPONSE* r)
{
	const BOOL ok = (r->common.msgFlags & CB_RESPONSE_OK) != 0;
	void* data = ok ? malloc(r->cbRequested + 1) : NULL;
	if (data)
		memcpy(data, r->requestedData, r->cbRequested);
	rd_emit(OP_FILE_DATA, (int)r->streamId, data != NULL, 0, 0, 0, data, data ? (int)r->cbRequested : 0);
	return CHANNEL_RC_OK;
}

void clipboard_attach(CliprdrClientContext* c)
{
	g_clip = c;
	g_ready = FALSE;
	if (!c)
		return;
	c->MonitorReady = on_ready;
	c->ServerCapabilities = on_capabilities;
	c->ServerFormatList = on_server_offer;
	c->ServerFormatListResponse = on_offer_response;
	c->ServerFormatDataRequest = on_server_request;
	c->ServerFormatDataResponse = on_server_data;
	c->ServerFileContentsRequest = on_file_request;
	c->ServerFileContentsResponse = on_file_data;
}

void clipboard_offer(int mask)
{
	g_offer = mask; /* may come before the channel is ready; on_ready sends it then */
	if (g_ready)
		(void)send_offer();
}

void clipboard_request(int format)
{
	const CLIPRDR_FORMAT_DATA_REQUEST r = { .common = { .msgType = CB_FORMAT_DATA_REQUEST },
		                                    .requestedFormatId = (UINT32)format };
	if (g_clip)
		(void)g_clip->ClientFormatDataRequest(g_clip, &r);
}

void clipboard_answer(void* data, int size)
{
	const CLIPRDR_FORMAT_DATA_RESPONSE r = {
		.common = { .msgType = CB_FORMAT_DATA_RESPONSE,
		            .msgFlags = data ? CB_RESPONSE_OK : CB_RESPONSE_FAIL,
		            .dataLen = (UINT32)size },
		.requestedFormatData = data
	};
	if (g_clip)
		(void)g_clip->ClientFormatDataResponse(g_clip, &r);
	free(data);
}

void clipboard_file_request(FilePiece* p)
{
	const CLIPRDR_FILE_CONTENTS_REQUEST r = { .common = { .msgType = CB_FILECONTENTS_REQUEST },
		                                      .streamId = (UINT32)p->stream,
		                                      .listIndex = (UINT32)p->index,
		                                      .dwFlags = p->wants_size ? FILECONTENTS_SIZE
		                                                               : FILECONTENTS_RANGE,
		                                      .nPositionLow = (UINT32)p->pos,
		                                      .nPositionHigh = (UINT32)p->pos_high,
		                                      .cbRequested = (UINT32)p->size };
	if (g_clip)
		(void)g_clip->ClientFileContentsRequest(g_clip, &r);
	free(p);
}

void clipboard_file_answer(void* data, int size, int stream)
{
	const CLIPRDR_FILE_CONTENTS_RESPONSE r = {
		.common = { .msgType = CB_FILECONTENTS_RESPONSE,
		            .msgFlags = data ? CB_RESPONSE_OK : CB_RESPONSE_FAIL },
		.streamId = (UINT32)stream,
		.cbRequested = (UINT32)size,
		.requestedData = data
	};
	if (g_clip)
		(void)g_clip->ClientFileContentsResponse(g_clip, &r);
	free(data);
}
