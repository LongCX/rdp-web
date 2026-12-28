#pragma once
#include <freerdp/freerdp.h>
#include <freerdp/transport_io.h>

void net_init(void);
BOOL net_install(rdpContext* context); /* before connecting */
