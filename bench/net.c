// A bad network between two network namespaces, for kernels without netem.
//   net <namespace A> <namespace B> <one-way delay ms> <loss %> <Mbit/s> [jitter ms]
// Creates "bad0" in both: 10.9.0.1 in A, 10.9.0.2 in B. Drops when more than 100 ms are queued.
#define _GNU_SOURCE
#include <fcntl.h>
#include <linux/if_tun.h>
#include <net/if.h>
#include <poll.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>
#define N 65536
typedef struct { double at; int len; unsigned char b[1600]; } P;
static double now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec+t.tv_nsec*1e-9;}
static int tun(const char*ns,const char*ip){char s[300];snprintf(s,300,"/var/run/netns/%s",ns);int n=open(s,O_RDONLY),home=open("/proc/self/ns/net",O_RDONLY);
 if(n<0||setns(n,0)){perror(ns);exit(1);}int f=open("/dev/net/tun",O_RDWR|O_NONBLOCK);struct ifreq r={.ifr_flags=IFF_TUN|IFF_NO_PI};strcpy(r.ifr_name,"bad0");if(ioctl(f,TUNSETIFF,&r)){perror("tun");exit(1);}
 snprintf(s,300,"ip addr add %s/24 dev bad0 && ip link set bad0 mtu 1280 up && ip link set lo up",ip);if(system(s))exit(1);setns(home,0);return f;}
int main(int c,char**v){if(c<6)return 1;double delay=atof(v[3])/1e3,loss=atof(v[4])/100,rate=atof(v[5])*1e6/8,jitter=c>6?atof(v[6])/1e3:0;
 int f[2]={tun(v[1],"10.9.0.1"),tun(v[2],"10.9.0.2")};P*q[2]={malloc(N*sizeof(P)),malloc(N*sizeof(P))};unsigned h[2]={0},t[2]={0};double free_[2]={0},last[2]={0};long seen[2]={0},lost[2]={0};
 srand(3);puts("up");fflush(stdout);
 for(;;){double n=now(),next=n+.05;for(int d=0;d<2;d++){while(t[d]!=h[d]&&q[d][t[d]%N].at<=n){P*p=&q[d][t[d]++%N];if(write(f[!d],p->b,p->len)<0){}}if(t[d]!=h[d]&&q[d][t[d]%N].at<next)next=q[d][t[d]%N].at;}
  struct timespec ts={0,(long)((next>n?next-n:0)*1e9)};struct pollfd p[2]={{f[0],POLLIN,0},{f[1],POLLIN,0}};ppoll(p,2,&ts,0);
  for(int d=0;d<2;d++)for(int k=0;k<64;k++){P*x=&q[d][h[d]%N];int l=read(f[d],x->b,1600);if(l<=0)break;n=now();seen[d]++;
   if((double)rand()/RAND_MAX<loss||h[d]-t[d]>=N-1||free_[d]-n>.1){lost[d]++;continue;}
   if(free_[d]<n)free_[d]=n;free_[d]+=l/rate;x->len=l;x->at=free_[d]+delay+jitter*rand()/RAND_MAX;if(x->at<last[d])x->at=last[d];last[d]=x->at;h[d]++;}}}
