/* Network layer for FreeRDP: the render worker owns the WebSocket and hands received messages over
 * through shared memory, so reading needs no call into another thread. */
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include <winpr/synch.h>
#include "net.h"

typedef struct Chunk { struct Chunk* next; int size, used; BYTE data[]; } Chunk;
enum { CLOSED, CONNECTING, OPEN };

static CRITICAL_SECTION g_lock;
static HANDLE g_event; /* set while there is something to read, or the connection has ended */
static Chunk *g_first, *g_last;
static int g_state;

extern void rd_net_open(const char* host, int port); /* library.js */
extern void rd_net_send(void* data, int size);       /* frees data */
extern void rd_net_close(void);

void net_init(void)
{
	InitializeCriticalSection(&g_lock);
	g_event = CreateEvent(NULL, TRUE, FALSE, NULL);
}

/* ---- called on the render worker ---- */

EMSCRIPTEN_KEEPALIVE void* rd_net_chunk(int size)
{
	Chunk* c = malloc(sizeof(Chunk) + (size_t)size);
	if (c)
		*c = (Chunk){ .size = size };
	return c ? c->data : NULL;
}

EMSCRIPTEN_KEEPALIVE void rd_net_received(void* data)
{
	Chunk* c = (Chunk*)((BYTE*)data - offsetof(Chunk, data));
	EnterCriticalSection(&g_lock);
	const BOOL wake = !g_first;
	if (g_first)
		g_last->next = c;
	else
		g_first = c;
	g_last = c;
	LeaveCriticalSection(&g_lock);
	if (wake)
		SetEvent(g_event);
}

EMSCRIPTEN_KEEPALIVE void rd_net_state(int open)
{
	EnterCriticalSection(&g_lock);
	g_state = open ? OPEN : CLOSED;
	LeaveCriticalSection(&g_lock);
	SetEvent(g_event);
}

/* ---- called on the protocol thread ---- */

static int net_read(void* ctx, void* data, int size)
{
	int n = 0;
	EnterCriticalSection(&g_lock);
	while (g_first && n < size)
	{
		Chunk* c = g_first;
		const int part = MIN(size - n, c->size - c->used);
		memcpy((BYTE*)data + n, c->data + c->used, (size_t)part);
		n += part;
		c->used += part;
		if (c->used == c->size)
		{
			g_first = c->next;
			free(c);
		}
	}
	const int state = g_state;
	if (!g_first && state == OPEN)
		ResetEvent(g_event);
	LeaveCriticalSection(&g_lock);
	if (n > 0)
		return n;
	errno = state == OPEN ? EAGAIN : ECONNRESET;
	return state == OPEN ? 0 : -1;
}

static int net_write(void* ctx, const void* data, int size)
{
	void* copy = malloc((size_t)size);
	if (!copy || g_state != OPEN)
	{
		free(copy);
		errno = ECONNRESET;
		return -1;
	}
	memcpy(copy, data, (size_t)size);
	rd_net_send(copy, size);
	return size;
}

static BOOL net_close(void* ctx)
{
	rd_net_close();
	return TRUE;
}

static BOOL net_wait(void* ctx, BOOL write, DWORD timeout)
{
	return write || WaitForSingleObject(g_event, timeout) == WAIT_OBJECT_0;
}

static HANDLE net_event(void* ctx)
{
	return g_event;
}

static rdpTransportLayer* net_connect(rdpTransport* t, const char* host, int port, DWORD timeout)
{
	EnterCriticalSection(&g_lock);
	while (g_first)
	{
		Chunk* c = g_first;
		g_first = c->next;
		free(c);
	}
	g_state = CONNECTING;
	LeaveCriticalSection(&g_lock);
	ResetEvent(g_event);
	rd_net_open(host, port);
	if (WaitForSingleObject(g_event, timeout) != WAIT_OBJECT_0 || g_state != OPEN)
		return NULL;
	ResetEvent(g_event);

	rdpTransportLayer* l = transport_layer_new(t, 0);
	if (!l)
		return NULL;
	l->Read = net_read;
	l->Write = net_write;
	l->Close = net_close;
	l->Wait = net_wait;
	l->GetEvent = net_event;
	return l;
}

BOOL net_install(rdpContext* c)
{
	rdpTransportIo io = *freerdp_get_io_callbacks(c);
	io.ConnectLayer = net_connect;
	return freerdp_set_io_callbacks(c, &io);
}
