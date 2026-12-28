#pragma once
#include <winpr/user.h>
#include <freerdp/client/cliprdr.h>
#include "emit.h"

enum ClipKind { CLIP_TEXT, CLIP_HTML, CLIP_PNG, CLIP_DIB, CLIP_FILES, CLIP_KINDS }; /* src/clipboard.ts */
enum { ID_HTML = 0xC001, ID_PNG = 0xC002, ID_FILES = 0xC003 };

void clipboard_attach(CliprdrClientContext* channel); /* NULL when the channel closes */
void clipboard_offer(int mask);                       /* the browser's clipboard changed */
void clipboard_request(int format);                   /* answered with OP_CLIP_DATA */
void clipboard_answer(void* data, int size);          /* to OP_CLIP_WANTED; takes data, NULL: failed */

/* Files: the formats only carry their names and sizes, the contents are asked for piece by piece. */
typedef struct { int stream, index, wants_size, pos, pos_high, size; } FilePiece;
void clipboard_file_request(FilePiece* p);                   /* takes p; answered with OP_FILE_DATA */
void clipboard_file_answer(void* data, int size, int stream); /* to OP_FILE_WANTED, like clipboard_answer */
