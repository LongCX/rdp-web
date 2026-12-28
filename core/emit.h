#pragma once

enum Op /* keep in sync with src/render.ts and src/worker.ts */
{
	OP_RESET = 1, OP_CREATE, OP_DELETE, OP_MAP, OP_START, OP_END, OP_VIDEO, OP_PIXELS, OP_FILL,
	OP_COPY, OP_TO_CACHE, OP_FROM_CACHE, OP_EVICT, OP_CURSOR, OP_CURSOR_SET, OP_CERT, OP_STATE,
	OP_CLIP_OFFER, OP_CLIP_WANTED, OP_CLIP_DATA,
	OP_VIDEO444, OP_FILE_WANTED, OP_FILE_DATA
};
/* Queued to the render worker's thread; `data` (malloc'ed or NULL) is freed there. */
extern void rd_emit(int op, int a, int b, int c, int d, int e, void* data, int len);
