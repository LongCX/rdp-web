/* Pipes and poll() in shared memory.
 *
 * WinPR builds its events on pipe2() and poll(). Emscripten runs those on the module's main thread,
 * so every SetEvent, ResetEvent or wait, dozens per RDP packet, costs a round trip between threads.
 * Sockets don't take part (see net.c), so pipes can live entirely in shared memory. The linker's
 * --wrap option (build-client.sh) puts these in place of the C library's functions. */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdatomic.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

enum { BASE = 1 << 20, SLOTS = 8192 }; /* descriptors BASE + 2 * slot (read end) and + 1 (write end) */
static struct { atomic_int ends, bytes; } g_pipe[SLOTS];
static atomic_int g_writes, g_sleepers;

int __real_poll(struct pollfd*, nfds_t, int);
ssize_t __real_read(int, void*, size_t);
ssize_t __real_write(int, const void*, size_t);
int __real_close(int);
int __real_fcntl(int, int, ...);

static int slot_of(int fd)
{
	return fd >= BASE && fd < BASE + 2 * SLOTS ? (fd - BASE) / 2 : -1;
}

int __wrap_pipe2(int fds[2], int flags) /* WinPR does not use plain pipe() */
{
	static atomic_uint next;
	for (int i = 0; i < SLOTS; i++)
	{
		const int s = (int)(atomic_fetch_add(&next, 1) % SLOTS);
		int none = 0;
		if (!atomic_compare_exchange_strong(&g_pipe[s].ends, &none, 3))
			continue;
		atomic_store(&g_pipe[s].bytes, 0);
		fds[0] = BASE + 2 * s;
		fds[1] = fds[0] + 1;
		return 0;
	}
	errno = EMFILE;
	return -1;
}

int __wrap_close(int fd)
{
	const int s = slot_of(fd);
	if (s < 0)
		return __real_close(fd);
	atomic_fetch_and(&g_pipe[s].ends, fd & 1 ? ~2 : ~1);
	return 0;
}

int __wrap_fcntl(int fd, int cmd, int arg)
{
	return slot_of(fd) < 0 ? __real_fcntl(fd, cmd, arg) : 0;
}

/* only the number of bytes is kept: WinPR's events never look at the content */
ssize_t __wrap_write(int fd, const void* data, size_t n)
{
	const int s = slot_of(fd);
	if (s < 0)
		return __real_write(fd, data, n);
	atomic_fetch_add(&g_pipe[s].bytes, (int)n);
	atomic_fetch_add(&g_writes, 1);
	if (atomic_load(&g_sleepers))
		__builtin_wasm_memory_atomic_notify((int*)&g_writes, ~0u);
	return (ssize_t)n;
}

ssize_t __wrap_read(int fd, void* data, size_t n)
{
	const int s = slot_of(fd);
	if (s < 0)
		return __real_read(fd, data, n);
	int have = atomic_load(&g_pipe[s].bytes), take;
	do
	{
		take = have < (int)n ? have : (int)n;
		if (take <= 0)
		{
			errno = EAGAIN;
			return -1;
		}
	} while (!atomic_compare_exchange_weak(&g_pipe[s].bytes, &have, have - take));
	memset(data, '-', (size_t)take);
	return take;
}

static long long now_ns(void)
{
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	return t.tv_sec * 1000000000LL + t.tv_nsec;
}

int __wrap_poll(struct pollfd* p, nfds_t n, int timeout)
{
	for (nfds_t i = 0; i < n; i++)
		if (slot_of(p[i].fd) < 0)
			return __real_poll(p, n, timeout);

	const long long end = timeout > 0 ? now_ns() + timeout * 1000000LL : 0;
	for (;;)
	{
		const int seen = atomic_load(&g_writes);
		int ready = 0;
		for (nfds_t i = 0; i < n; i++)
		{
			const int can = p[i].fd & 1 ? POLLOUT
			                            : (atomic_load(&g_pipe[slot_of(p[i].fd)].bytes) > 0 ? POLLIN : 0);
			p[i].revents = (short)(p[i].events & can);
			ready += p[i].revents != 0;
		}
		if (ready || timeout == 0)
			return ready;
		const long long left = timeout < 0 ? -1 : end - now_ns();
		if (timeout > 0 && left <= 0)
			return 0;
		atomic_fetch_add(&g_sleepers, 1);
		__builtin_wasm_memory_atomic_wait32((int*)&g_writes, seen, left);
		atomic_fetch_sub(&g_sleepers, 1);
	}
}
