/* Thin browser client on FreeRDP's libraries.
 *
 * The RDP protocol runs on one pthread. Everything that ends up on screen is forwarded, in order,
 * to the render worker (library.js -> src/render.ts), which owns the surfaces. H.264 is forwarded
 * still compressed; the other codecs are decoded by FreeRDP and forwarded as RGBA rectangles. */
#include <emscripten.h>
#include <emscripten/eventloop.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <winpr/synch.h>
#include <winpr/thread.h>
#include <freerdp/freerdp.h>
#include <freerdp/addin.h>
#include <freerdp/client.h>
#include <freerdp/client/channels.h>
#include <freerdp/client/cmdline.h>
#include <freerdp/client/rdpgfx.h>
#include <freerdp/channels/channels.h>
#include <freerdp/channels/rdpgfx.h>
#include <freerdp/codec/color.h>
#include <freerdp/gdi/gdi.h>
#include <freerdp/gdi/gfx.h>
#include <freerdp/client/disp.h>
#include <freerdp/channels/disp.h>
#include "clipboard.h"
#include "emit.h"
#include "net.h"

enum Input { IN_KEY = 1, IN_MOUSE, IN_XMOUSE, IN_SYNC, IN_ACK, IN_STOP, IN_CLIP_OFFER, IN_CLIP_REQUEST,
	         IN_CLIP_ANSWER, IN_RESIZE, IN_VISIBLE, IN_UNICODE, IN_FILE_REQUEST, IN_FILE_ANSWER };
typedef struct { int type, a, b, c; } InputEvent;

typedef struct
{
	rdpClientContext common;
	RdpgfxClientContext* gfx;
	pcRdpgfxSurfaceCommand decode;
	pcRdpgfxCreateSurface create;
	pcRdpgfxDeleteSurface destroy;
	pcRdpgfxResetGraphics reset;
	UINT32 acked;
	int cursors;
} Client;
typedef struct { rdpPointer base; int id; } Cursor;

#define RING 4096
static InputEvent g_ring[RING];
static atomic_uint g_head, g_tail;
static HANDLE g_input, g_certAnswer;
static atomic_int g_certOk;
static atomic_bool g_running;
static bool g_avc444; /* the renderer can combine the two pictures of AVC444 */

/* The display control channel: opens on the dynamic channels' thread, is used by the protocol thread. */
static _Atomic(DispClientContext*) g_disp; /* set once the server has sent its limits */
#define MONITORS 16
typedef struct { int x, y, w, h, scale, mmW, mmH; } Monitor; /* the first one is the primary; see src/session/layout.ts */
typedef struct { int n; Monitor m[MONITORS]; } Layout;
static Layout g_wanted, g_asked; /* the windows' sizes and the last ones requested */

static void take_layout(Layout* l, Monitor* m, int n) /* frees m */
{
	memset(l, 0, sizeof(*l));
	l->n = MIN(n, MONITORS);
	memcpy(l->m, m, (size_t)l->n * sizeof(*m));
	free(m);
}

/* ---- pixels ---------------------------------------------------------------------------- */

static void emit_pixels(int surface, const BYTE* src, UINT32 stride, const RECTANGLE_16* r)
{
	const int w = r->right - r->left, h = r->bottom - r->top;
	if (w <= 0 || h <= 0)
		return;
	UINT32* out = malloc((size_t)w * h * 4);
	if (!out)
		return;
	UINT32* dst = out;
	for (int y = r->top; y < r->bottom; y++, dst += w)
	{
		const UINT32* s = (const UINT32*)(src + (size_t)y * stride) + r->left;
		for (int x = 0; x < w; x++) /* BGRX -> RGBA, opaque */
			dst[x] = 0xFF000000u | (s[x] & 0xFF00u) | ((s[x] >> 16) & 0xFFu) | ((s[x] & 0xFFu) << 16);
	}
	rd_emit(OP_PIXELS, surface, r->left, r->top, w, h, out, w * h * 4);
}

static void* copy_of(const void* p, size_t n)
{
	void* d = malloc(n ? n : 1);
	if (d && n)
		memcpy(d, p, n);
	return d;
}

/* ---- resolution ---------------------------------------------------------------------------- */

static UINT32 device_scale(int scale) /* the only values the protocol knows */
{
	return scale >= 180 ? 180 : scale >= 140 ? 140 : 100;
}

/* For the connection request. */
static BOOL set_monitors(rdpSettings* s, const Layout* l)
{
	rdpMonitor all[MONITORS] = { 0 };
	int w = 0, h = 0;
	for (int i = 0; i < l->n; i++)
	{
		const Monitor* m = &l->m[i];
		w = MAX(w, m->x + m->w);
		h = MAX(h, m->y + m->h);
		all[i] = (rdpMonitor){ .x = m->x - l->m[0].x, .y = m->y - l->m[0].y, .width = m->w,
			                   .height = m->h, .is_primary = i == 0, .orig_screen = (UINT32)i,
			                   .attributes = { (UINT32)m->mmW, (UINT32)m->mmH, ORIENTATION_LANDSCAPE, (UINT32)m->scale,
			                                   device_scale(m->scale) } };
	}
	return freerdp_settings_set_uint32(s, FreeRDP_DesktopWidth, (UINT32)w) &&
	       freerdp_settings_set_uint32(s, FreeRDP_DesktopHeight, (UINT32)h) &&
	       freerdp_settings_set_uint32(s, FreeRDP_DesktopPhysicalWidth, (UINT32)l->m[0].mmW) &&
	       freerdp_settings_set_uint32(s, FreeRDP_DesktopPhysicalHeight, (UINT32)l->m[0].mmH) &&
	       freerdp_settings_set_uint32(s, FreeRDP_DesktopScaleFactor, (UINT32)l->m[0].scale) &&
	       freerdp_settings_set_uint32(s, FreeRDP_DeviceScaleFactor, device_scale(l->m[0].scale)) &&
	       (l->n == 1 || (freerdp_settings_set_bool(s, FreeRDP_UseMultimon, TRUE) &&
	                      freerdp_settings_set_monitor_def_array_sorted(s, all, (size_t)l->n)));
}

static UINT disp_ready(DispClientContext* d, UINT32 monitors, UINT32 factorA, UINT32 factorB)
{
	atomic_store(&g_disp, d);
	SetEvent(g_input); /* the window may have changed meanwhile */
	return CHANNEL_RC_OK;
}

/* Servers answer with a graphics reset or a reactivation, or keep their size. */
static void request_size(void)
{
	DispClientContext* d = atomic_load(&g_disp);
	if (!d || memcmp(&g_wanted, &g_asked, sizeof(g_asked)) == 0)
		return;
	g_asked = g_wanted;
	DISPLAY_CONTROL_MONITOR_LAYOUT all[MONITORS] = { 0 };
	const Monitor* first = &g_wanted.m[0];
	for (int i = 0; i < g_wanted.n; i++)
	{
		const Monitor* m = &g_wanted.m[i];
		all[i] = (DISPLAY_CONTROL_MONITOR_LAYOUT){
			.Flags = i ? 0 : DISPLAY_CONTROL_MONITOR_PRIMARY,
			.Left = m->x - first->x, /* the primary monitor is at 0,0 */
			.Top = m->y - first->y,
			.Width = (UINT32)m->w,
			.Height = (UINT32)m->h,
			.PhysicalWidth = (UINT32)m->mmW,
			.PhysicalHeight = (UINT32)m->mmH,
			.Orientation = ORIENTATION_LANDSCAPE,
			.DesktopScaleFactor = (UINT32)m->scale,
			.DeviceScaleFactor = device_scale(m->scale)
		};
	}
	(void)d->SendMonitorLayout(d, (UINT32)g_wanted.n, all);
}

/* ---- graphics pipeline ----------------------------------------------------------------- */

static UINT gfx_reset(RdpgfxClientContext* c, const RDPGFX_RESET_GRAPHICS_PDU* p)
{
	Client* cl = (Client*)((rdpGdi*)c->custom)->context;
	const UINT rc = cl->reset(c, p);
	rd_emit(OP_RESET, (int)p->width, (int)p->height, 0, 0, 0, NULL, 0);
	return rc;
}

static UINT gfx_create(RdpgfxClientContext* c, const RDPGFX_CREATE_SURFACE_PDU* p)
{
	Client* cl = (Client*)((rdpGdi*)c->custom)->context;
	rd_emit(OP_CREATE, p->surfaceId, p->width, p->height, 0, 0, NULL, 0);
	return cl->create(c, p);
}

static UINT gfx_delete(RdpgfxClientContext* c, const RDPGFX_DELETE_SURFACE_PDU* p)
{
	Client* cl = (Client*)((rdpGdi*)c->custom)->context;
	rd_emit(OP_DELETE, p->surfaceId, 0, 0, 0, 0, NULL, 0);
	return cl->destroy(c, p);
}

static UINT gfx_map(RdpgfxClientContext* c, const RDPGFX_MAP_SURFACE_TO_OUTPUT_PDU* p)
{
	rd_emit(OP_MAP, p->surfaceId, (int)p->outputOriginX, (int)p->outputOriginY, 0, 0, NULL, 0);
	return CHANNEL_RC_OK;
}

static UINT gfx_map_scaled(RdpgfxClientContext* c, const RDPGFX_MAP_SURFACE_TO_SCALED_OUTPUT_PDU* p)
{
	rd_emit(OP_MAP, p->surfaceId, (int)p->outputOriginX, (int)p->outputOriginY, (int)p->targetWidth,
	        (int)p->targetHeight, NULL, 0);
	return CHANNEL_RC_OK;
}

static UINT gfx_start(RdpgfxClientContext* c, const RDPGFX_START_FRAME_PDU* p)
{
	((rdpGdi*)c->custom)->frameId = p->frameId;
	rd_emit(OP_START, (int)p->frameId, 0, 0, 0, 0, NULL, 0);
	return CHANNEL_RC_OK;
}

static UINT gfx_end(RdpgfxClientContext* c, const RDPGFX_END_FRAME_PDU* p)
{
	rd_emit(OP_END, (int)p->frameId, 0, 0, 0, 0, NULL, 0);
	return CHANNEL_RC_OK;
}

static UINT gfx_avc444(const RDPGFX_SURFACE_COMMAND* cmd)
{
	const RDPGFX_AVC444_BITMAP_STREAM* bs = cmd->extra;
	if (!bs)
		return ERROR_INTERNAL_ERROR;
	const RDPGFX_AVC420_BITMAP_STREAM *a = &bs->bitstream[0], *b = &bs->bitstream[1];
	const UINT32 rectsB = bs->LC == 0 ? b->meta.numRegionRects : 0;
	const size_t head = a->meta.numRegionRects * sizeof(RECTANGLE_16);
	const size_t headB = rectsB * sizeof(RECTANGLE_16), sizeB = bs->LC == 0 ? b->length : 0;
	BYTE* data = malloc(head + headB + a->length + sizeB + 1);
	if (!data)
		return ERROR_NOT_ENOUGH_MEMORY;
	memcpy(data, a->meta.regionRects, head);
	if (headB)
		memcpy(data + head, b->meta.regionRects, headB);
	memcpy(data + head + headB, a->data, a->length);
	if (sizeB)
		memcpy(data + head + headB + a->length, b->data, sizeB);
	rd_emit(OP_VIDEO444, (int)cmd->surfaceId,
	        bs->LC | (cmd->codecId == RDPGFX_CODECID_AVC444v2 ? 16 : 0), (int)a->meta.numRegionRects,
	        (int)rectsB, (int)a->length, data, (int)(head + headB + a->length + sizeB));
	return CHANNEL_RC_OK;
}

static UINT gfx_command(RdpgfxClientContext* c, const RDPGFX_SURFACE_COMMAND* cmd)
{
	Client* cl = (Client*)((rdpGdi*)c->custom)->context;
	if (g_avc444 && (cmd->codecId == RDPGFX_CODECID_AVC444 || cmd->codecId == RDPGFX_CODECID_AVC444v2))
		return gfx_avc444(cmd);
	if (cmd->codecId != RDPGFX_CODECID_AVC420)
		return cl->decode(c, cmd); /* reports its rectangles through gfx_area */

	const RDPGFX_AVC420_BITMAP_STREAM* bs = cmd->extra;
	if (!bs)
		return ERROR_INTERNAL_ERROR;
	const size_t rects = bs->meta.numRegionRects * sizeof(RECTANGLE_16);
	BYTE* data = malloc(rects + bs->length + 1);
	if (!data)
		return ERROR_NOT_ENOUGH_MEMORY;
	memcpy(data, bs->meta.regionRects, rects);
	memcpy(data + rects, bs->data, bs->length);
	rd_emit(OP_VIDEO, (int)cmd->surfaceId, (int)bs->meta.numRegionRects, 0, 0, 0, data,
	        (int)(rects + bs->length));
	return CHANNEL_RC_OK;
}

static UINT gfx_area(RdpgfxClientContext* c, UINT16 id, UINT32 n, const RECTANGLE_16* rects)
{
	const gdiGfxSurface* s = c->GetSurfaceData(c, id);
	if (!s)
		return ERROR_NOT_FOUND;
	for (UINT32 i = 0; i < n; i++)
	{
		RECTANGLE_16 r = rects[i];
		r.right = MIN(r.right, s->width);
		r.bottom = MIN(r.bottom, s->height);
		emit_pixels(id, s->data, s->scanline, &r);
	}
	return CHANNEL_RC_OK;
}

static UINT gfx_no_update(RdpgfxClientContext* c)
{
	return CHANNEL_RC_OK;
}

static UINT gfx_fill(RdpgfxClientContext* c, const RDPGFX_SOLID_FILL_PDU* p)
{
	const size_t n = p->fillRectCount * sizeof(RECTANGLE_16);
	rd_emit(OP_FILL, p->surfaceId, p->fillPixel.R << 16 | p->fillPixel.G << 8 | p->fillPixel.B, 0, 0,
	        0, copy_of(p->fillRects, n), (int)n);
	return CHANNEL_RC_OK;
}

/* source rectangle first, then the destination points */
static void* rect_and_points(const RECTANGLE_16* r, const RDPGFX_POINT16* pts, UINT16 n, int* len)
{
	*len = (int)(sizeof(*r) + n * sizeof(*pts));
	BYTE* d = malloc((size_t)*len);
	if (d)
	{
		memcpy(d, r, sizeof(*r));
		memcpy(d + sizeof(*r), pts, n * sizeof(*pts));
	}
	return d;
}

static UINT gfx_copy(RdpgfxClientContext* c, const RDPGFX_SURFACE_TO_SURFACE_PDU* p)
{
	int len = 0;
	void* d = rect_and_points(&p->rectSrc, p->destPts, p->destPtsCount, &len);
	rd_emit(OP_COPY, p->surfaceIdSrc, p->surfaceIdDest, 0, 0, 0, d, len);
	return CHANNEL_RC_OK;
}

static UINT gfx_to_cache(RdpgfxClientContext* c, const RDPGFX_SURFACE_TO_CACHE_PDU* p)
{
	rd_emit(OP_TO_CACHE, p->surfaceId, p->cacheSlot, 0, 0, 0, copy_of(&p->rectSrc, sizeof(p->rectSrc)),
	        sizeof(p->rectSrc));
	return CHANNEL_RC_OK;
}

static UINT gfx_from_cache(RdpgfxClientContext* c, const RDPGFX_CACHE_TO_SURFACE_PDU* p)
{
	const size_t n = p->destPtsCount * sizeof(RDPGFX_POINT16);
	rd_emit(OP_FROM_CACHE, p->surfaceId, p->cacheSlot, 0, 0, 0, copy_of(p->destPts, n), (int)n);
	return CHANNEL_RC_OK;
}

static UINT gfx_evict(RdpgfxClientContext* c, const RDPGFX_EVICT_CACHE_ENTRY_PDU* p)
{
	rd_emit(OP_EVICT, p->cacheSlot, 0, 0, 0, 0, NULL, 0);
	return CHANNEL_RC_OK;
}

static UINT gfx_open(RdpgfxClientContext* c, BOOL* advertise, BOOL* acks)
{
	*advertise = TRUE;
	*acks = FALSE; /* the renderer decides when, see IN_ACK */
	return CHANNEL_RC_OK;
}

static void on_channel(void* context, const ChannelConnectedEventArgs* e)
{
	Client* cl = context;
	if (strcmp(e->name, CLIPRDR_SVC_CHANNEL_NAME) == 0)
	{
		clipboard_attach(e->pInterface);
		return;
	}
	if (strcmp(e->name, DISP_DVC_CHANNEL_NAME) == 0)
	{
		((DispClientContext*)e->pInterface)->DisplayControlCaps = disp_ready;
		return;
	}
	if (strcmp(e->name, RDPGFX_DVC_CHANNEL_NAME) != 0)
	{
		freerdp_client_OnChannelConnectedEventHandler(context, e);
		return;
	}
	rdpSettings* s = cl->common.context.settings;
	RdpgfxClientContext* g = e->pInterface;
	if (!gdi_graphics_pipeline_init_ex(cl->common.context.gdi, g, NULL, NULL, gfx_area))
		return;
	/* Channels run without threads of their own (FreeRDP_ThreadingFlags), but codecs may use several.
	 * That setting can't be changed for a moment here: this is the dynamic channels' thread, and the
	 * protocol thread reads it for every packet of the other channels. */
	rdpCodecs* codecs = freerdp_client_codecs_new(0);
	if (codecs && freerdp_client_codecs_prepare(codecs, FREERDP_CODEC_ALL,
	                                            freerdp_settings_get_uint32(s, FreeRDP_DesktopWidth),
	                                            freerdp_settings_get_uint32(s, FreeRDP_DesktopHeight)))
	{
		freerdp_client_codecs_free(g->codecs);
		g->codecs = codecs;
	}
	else
		freerdp_client_codecs_free(codecs);
	cl->gfx = g;
	cl->acked = 0;
	cl->decode = g->SurfaceCommand;
	cl->create = g->CreateSurface;
	cl->destroy = g->DeleteSurface;
	cl->reset = g->ResetGraphics;
	g->OnOpen = gfx_open;
	g->ResetGraphics = gfx_reset;
	g->StartFrame = gfx_start;
	g->EndFrame = gfx_end;
	g->SurfaceCommand = gfx_command;
	g->CreateSurface = gfx_create;
	g->DeleteSurface = gfx_delete;
	g->MapSurfaceToOutput = gfx_map;
	g->MapSurfaceToScaledOutput = gfx_map_scaled;
	g->SolidFill = gfx_fill;
	g->SurfaceToSurface = gfx_copy;
	g->SurfaceToCache = gfx_to_cache;
	g->CacheToSurface = gfx_from_cache;
	g->EvictCacheEntry = gfx_evict;
	g->UpdateSurfaces = gfx_no_update;
}

static void off_channel(void* context, const ChannelDisconnectedEventArgs* e)
{
	Client* cl = context;
	if (strcmp(e->name, CLIPRDR_SVC_CHANNEL_NAME) == 0)
	{
		clipboard_attach(NULL);
		return;
	}
	if (strcmp(e->name, DISP_DVC_CHANNEL_NAME) == 0)
	{
		atomic_store(&g_disp, NULL);
		return;
	}
	if (strcmp(e->name, RDPGFX_DVC_CHANNEL_NAME) == 0)
		cl->gfx = NULL;
	freerdp_client_OnChannelDisconnectedEventHandler(context, e);
}

/* ---- classic updates (servers or phases without the graphics pipeline) ------------------- */

static BOOL begin_paint(rdpContext* c)
{
	HGDI_WND w = c->gdi->primary->hdc->hwnd;
	w->invalid->null = TRUE;
	w->ninvalid = 0;
	return TRUE;
}

static BOOL end_paint(rdpContext* c)
{
	const HGDI_WND w = c->gdi->primary->hdc->hwnd;
	if (w->invalid->null)
		return TRUE;
	for (int i = 0; i < w->ninvalid; i++)
	{
		const GDI_RGN* g = &w->cinvalid[i];
		const RECTANGLE_16 r = { (UINT16)MAX(g->x, 0), (UINT16)MAX(g->y, 0),
			                     (UINT16)MIN(g->x + g->w, c->gdi->width),
			                     (UINT16)MIN(g->y + g->h, c->gdi->height) };
		emit_pixels(-1, c->gdi->primary_buffer, c->gdi->stride, &r);
	}
	return TRUE;
}

static BOOL desktop_resize(rdpContext* c)
{
	const UINT32 w = freerdp_settings_get_uint32(c->settings, FreeRDP_DesktopWidth);
	const UINT32 h = freerdp_settings_get_uint32(c->settings, FreeRDP_DesktopHeight);
	rd_emit(OP_RESET, (int)w, (int)h, 0, 0, 0, NULL, 0);
	return gdi_resize(c->gdi, w, h);
}

/* ---- mouse cursor ------------------------------------------------------------------------ */

static BOOL cursor_new(rdpContext* c, rdpPointer* p)
{
	const size_t n = (size_t)p->width * p->height * 4;
	BYTE* px = calloc(1, n ? n : 1);
	if (!px)
		return FALSE;
	if (!freerdp_image_copy_from_pointer_data(px, PIXEL_FORMAT_RGBA32, p->width * 4, 0, 0, p->width,
	                                          p->height, p->xorMaskData, p->lengthXorMask,
	                                          p->andMaskData, p->lengthAndMask, p->xorBpp,
	                                          &c->gdi->palette))
	{
		free(px);
		return FALSE;
	}
	((Cursor*)p)->id = ++((Client*)c)->cursors;
	rd_emit(OP_CURSOR, ((Cursor*)p)->id, (int)p->width, (int)p->height, (int)p->xPos, (int)p->yPos,
	        px, (int)n);
	return TRUE;
}
static void cursor_free(rdpContext* c, rdpPointer* p)
{
	rd_emit(OP_CURSOR, ((Cursor*)p)->id, 0, 0, 0, 0, NULL, 0);
}
static BOOL cursor_set(rdpContext* c, rdpPointer* p)
{
	rd_emit(OP_CURSOR_SET, ((Cursor*)p)->id, 0, 0, 0, 0, NULL, 0);
	return TRUE;
}
static BOOL cursor_null(rdpContext* c)
{
	rd_emit(OP_CURSOR_SET, -1, 0, 0, 0, 0, NULL, 0);
	return TRUE;
}
static BOOL cursor_default(rdpContext* c)
{
	rd_emit(OP_CURSOR_SET, 0, 0, 0, 0, 0, NULL, 0);
	return TRUE;
}
static BOOL cursor_position(rdpContext* c, UINT32 x, UINT32 y)
{
	return TRUE;
}

/* ---- connection -------------------------------------------------------------------------- */

static BOOL pre_connect(freerdp* i)
{
	return PubSub_SubscribeChannelConnected(i->context->pubSub, on_channel) >= 0 &&
	       PubSub_SubscribeChannelDisconnected(i->context->pubSub, off_channel) >= 0;
}

static BOOL post_connect(freerdp* i)
{
	if (!gdi_init(i, PIXEL_FORMAT_BGRX32))
		return FALSE;
	rdpContext* c = i->context;
	c->update->BeginPaint = begin_paint;
	c->update->EndPaint = end_paint;
	c->update->DesktopResize = desktop_resize;
	const rdpPointer proto = { .size = sizeof(Cursor),
		                       .New = cursor_new,
		                       .Free = cursor_free,
		                       .Set = cursor_set,
		                       .SetNull = cursor_null,
		                       .SetDefault = cursor_default,
		                       .SetPosition = cursor_position };
	graphics_register_pointer(c->graphics, &proto);
	rd_emit(OP_RESET, c->gdi->width, c->gdi->height, 0, 0, 0, NULL, 0);
	rd_emit(OP_STATE, 1, 0, 0, 0, 0, NULL, 0);
	return TRUE;
}

static void post_disconnect(freerdp* i)
{
	PubSub_UnsubscribeChannelConnected(i->context->pubSub, on_channel);
	PubSub_UnsubscribeChannelDisconnected(i->context->pubSub, off_channel);
	gdi_free(i);
}

/* The page compares the fingerprint with the one it remembers, or asks the user. */
static DWORD verify_certificate(freerdp* i, const char* host, UINT16 port, const char* cn,
                                const char* subject, const char* issuer, const char* fp, DWORD flags)
{
	ResetEvent(g_certAnswer);
	rd_emit(OP_CERT, 0, 0, 0, 0, 0, strdup(fp), (int)strlen(fp));
	return (WaitForSingleObject(g_certAnswer, 120000) == WAIT_OBJECT_0 && atomic_load(&g_certOk)) ? 2 : 0;
}
static DWORD verify_changed(freerdp* i, const char* host, UINT16 port, const char* cn,
                            const char* subject, const char* issuer, const char* fp,
                            const char* oldSubject, const char* oldIssuer, const char* oldFp,
                            DWORD flags)
{
	return verify_certificate(i, host, port, cn, subject, issuer, fp, flags);
}

static BOOL client_new(freerdp* i, rdpContext* c)
{
	i->PreConnect = pre_connect;
	i->PostConnect = post_connect;
	i->PostDisconnect = post_disconnect;
	i->VerifyCertificateEx = verify_certificate;
	i->VerifyChangedCertificateEx = verify_changed;
	return TRUE;
}

static BOOL drain_input(Client* cl)
{
	rdpInput* in = cl->common.context.input;
	unsigned t = atomic_load(&g_tail);
	const unsigned h = atomic_load(&g_head);
	BOOL go = TRUE;
	for (; t != h; t++)
	{
		const InputEvent e = g_ring[t % RING];
		switch (e.type)
		{
			case IN_KEY:
				(void)freerdp_input_send_keyboard_event_ex(in, e.b != 0, e.c != 0, (UINT32)e.a);
				break;
			case IN_MOUSE:
				/* only the last of several plain moves matters */
				if (e.a == PTR_FLAGS_MOVE && t + 1 != h && g_ring[(t + 1) % RING].type == IN_MOUSE &&
				    g_ring[(t + 1) % RING].a == PTR_FLAGS_MOVE)
					break;
				(void)freerdp_input_send_mouse_event(in, (UINT16)e.a, (UINT16)e.b, (UINT16)e.c);
				break;
			case IN_XMOUSE:
				(void)freerdp_input_send_extended_mouse_event(in, (UINT16)e.a, (UINT16)e.b, (UINT16)e.c);
				break;
			case IN_SYNC:
				(void)freerdp_input_send_synchronize_event(in, (UINT32)e.a);
				break;
			case IN_ACK:
				if (cl->gfx && cl->gfx->FrameAcknowledge)
				{
					const RDPGFX_FRAME_ACKNOWLEDGE_PDU ack = { .queueDepth = e.b ? SUSPEND_FRAME_ACKNOWLEDGEMENT
						                                                        : QUEUE_DEPTH_UNAVAILABLE,
						                                       .frameId = (UINT32)e.a,
						                                       .totalFramesDecoded = ++cl->acked };
					(void)cl->gfx->FrameAcknowledge(cl->gfx, &ack);
				}
				break;
			case IN_UNICODE: /* one UTF-16 unit, down and up */
				(void)freerdp_input_send_unicode_keyboard_event(in, 0, (UINT16)e.a);
				(void)freerdp_input_send_unicode_keyboard_event(in, KBD_FLAGS_RELEASE, (UINT16)e.a);
				break;
			case IN_FILE_REQUEST:
				clipboard_file_request((FilePiece*)e.a);
				break;
			case IN_FILE_ANSWER:
				clipboard_file_answer((void*)e.a, e.b, e.c);
				break;
			case IN_VISIBLE: /* a server need not send pictures that nobody sees */
				(void)gdi_send_suppress_output(cl->common.context.gdi, !e.a);
				break;
			case IN_CLIP_OFFER:
				clipboard_offer(e.a);
				break;
			case IN_CLIP_REQUEST:
				clipboard_request(e.a);
				break;
			case IN_CLIP_ANSWER:
				clipboard_answer((void*)e.a, e.b);
				break;
			case IN_RESIZE:
				take_layout(&g_wanted, (Monitor*)e.a, e.b);
				break;
			default:
				go = FALSE;
				break;
		}
	}
	atomic_store(&g_tail, t);
	if (go)
		request_size();
	return go;
}

static DWORD WINAPI run(LPVOID arg)
{
	Client* cl = arg;
	rdpContext* c = &cl->common.context;
	bool lost = false; /* neither side wanted to end the session */
	if (freerdp_connect(c->instance))
	{
		while (!freerdp_shall_disconnect_context(c))
		{
			HANDLE ev[MAXIMUM_WAIT_OBJECTS] = { g_input };
			const DWORD n = freerdp_get_event_handles(c, ev + 1, MAXIMUM_WAIT_OBJECTS - 1);
			if (n == 0 || WaitForMultipleObjects(n + 1, ev, FALSE, INFINITE) == WAIT_FAILED)
				break;
			ResetEvent(g_input);
			if (!drain_input(cl))
				break;
			if (!freerdp_check_event_handles(c))
			{
				lost = !freerdp_shall_disconnect_context(c);
				break;
			}
		}
	}
	const UINT32 err = freerdp_get_last_error(c);
	const char* text = err ? freerdp_get_last_error_string(err) : "";
	freerdp_disconnect(c->instance);
	freerdp_client_context_free(c);
	atomic_store(&g_running, false);
	rd_emit(OP_STATE, 0, (int)err, lost, 0, 0, strdup(text), (int)strlen(text));
	return 0;
}

/* ---- called from the render worker --------------------------------------------------------- */

EMSCRIPTEN_KEEPALIVE int rd_start(const char* host, int port, const char* user, const char* domain,
                                  const char* pass, Monitor* monitors, int count,
                                  int h264, int microphone)
{
	bool idle = false;
	if (!atomic_compare_exchange_strong(&g_running, &idle, true))
		return -1;
	if (!g_input)
	{
		emscripten_runtime_keepalive_push(); /* there is no main(): live until the worker ends */
		g_input = CreateEvent(NULL, TRUE, FALSE, NULL);
		g_certAnswer = CreateEvent(NULL, TRUE, FALSE, NULL);
		net_init();
	}
	atomic_store(&g_head, 0);
	atomic_store(&g_tail, 0);
	g_avc444 = h264 > 1;
	atomic_store(&g_disp, NULL);
	take_layout(&g_wanted, monitors, count);
	g_asked = g_wanted;

	RDP_CLIENT_ENTRY_POINTS ep = { .Size = sizeof(RDP_CLIENT_ENTRY_POINTS_V1),
		                           .Version = RDP_CLIENT_INTERFACE_VERSION,
		                           .ContextSize = sizeof(Client),
		                           .ClientNew = client_new };
	rdpContext* c = freerdp_client_context_new(&ep);
	if (!c)
		goto fail;
	rdpSettings* s = c->settings;
	const BOOL ok =
	    net_install(c) && freerdp_settings_set_string(s, FreeRDP_ServerHostname, host) &&
	    freerdp_settings_set_uint32(s, FreeRDP_ServerPort, (UINT32)port) &&
	    freerdp_settings_set_string(s, FreeRDP_Username, user) &&
	    freerdp_settings_set_string(s, FreeRDP_Domain, *domain ? domain : NULL) &&
	    freerdp_settings_set_string(s, FreeRDP_Password, pass) &&
	    set_monitors(s, &g_wanted) &&
	    freerdp_settings_set_bool(s, FreeRDP_SupportDisplayControl, TRUE) &&
	    freerdp_settings_set_uint32(s, FreeRDP_ColorDepth, 32) &&
	    freerdp_set_connection_type(s, CONNECTION_TYPE_LAN) &&
	    freerdp_settings_set_bool(s, FreeRDP_SupportGraphicsPipeline, TRUE) &&
	    freerdp_settings_set_bool(s, FreeRDP_GfxH264, h264 != 0) &&
	    freerdp_settings_set_bool(s, FreeRDP_GfxAVC444, FALSE) &&
	    freerdp_settings_set_bool(s, FreeRDP_GfxAVC444v2, FALSE) &&
	    freerdp_settings_set_bool(s, FreeRDP_GfxProgressive, TRUE) &&
	    freerdp_settings_set_bool(s, FreeRDP_AudioPlayback, TRUE) &&
	    freerdp_settings_set_bool(s, FreeRDP_AudioCapture, microphone != 0) &&
	    freerdp_settings_set_bool(s, FreeRDP_RedirectClipboard, TRUE) &&
	    freerdp_settings_set_uint32(s, FreeRDP_ThreadingFlags, THREADING_FLAGS_DISABLE_THREADS);
	HANDLE t = ok ? CreateThread(NULL, 0, run, c, 0, NULL) : NULL;
	if (t)
	{
		CloseHandle(t);
		return 0;
	}
	freerdp_client_context_free(c);
fail:
	atomic_store(&g_running, false);
	return -1;
}

EMSCRIPTEN_KEEPALIVE void rd_input(int type, int a, int b, int c)
{
	const unsigned h = atomic_load(&g_head);
	if (h - atomic_load(&g_tail) >= RING)
		return;
	g_ring[h % RING] = (InputEvent){ type, a, b, c };
	atomic_store(&g_head, h + 1);
	SetEvent(g_input);
}

EMSCRIPTEN_KEEPALIVE void rd_cert_answer(int ok)
{
	atomic_store(&g_certOk, ok);
	SetEvent(g_certAnswer);
}
