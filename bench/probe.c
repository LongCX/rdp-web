// client-side black box: probe <secs> <keys?>: finds marker, polls pixels ~1 kHz, prints JSON
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/keysym.h>
#include <X11/extensions/XTest.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>
static double now(){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec+t.tv_nsec*1e-9;}
int cmp(const void*a,const void*b){double x=*(double*)a-*(double*)b;return x<0?-1:x>0;}
int main(int n,char**v){double S=atof(v[1]);int keys=atoi(v[2]);Display*d=XOpenDisplay(0);Window R=DefaultRootWindow(d);
int X=-1,Y=-1;double begin=now();
while(X<0){ // a slow network may still be bringing the scene
XImage*i=XGetImage(d,R,0,0,DisplayWidth(d,0),DisplayHeight(d,0),~0,ZPixmap);
for(int y=0;y<i->height&&X<0;y++)for(int x=0;x<i->width;x++){unsigned p=XGetPixel(i,x,y);if((p>>16&255)>200&&(p>>8&255)<70&&(p&255)>200){X=x;Y=y;break;}}
XDestroyImage(i);
if(X<0&&now()-begin>20){printf("{\"err\":\"marker not found\"}\n");return 1;}
if(X<0)usleep(20000);}
double waited=now()-begin;
KeyCode kc=XKeysymToKeycode(d,XK_a);double L[4096],G[65536];int nl=0,ng=0,miss=0,last=-1,ls=-1;double t0=now(),lt=0,tk=0,next=t0+.4;srand(7);long polls=0;double rel=0;
while(now()-t0<S){XImage*q=XGetImage(d,R,X+64,Y+32,192,1,~0,ZPixmap);double t=now();polls++;
 int s=(XGetPixel(q,32,0)>>8&255)>128;int c=0;for(int b=0;b<8;b++)c|=((XGetPixel(q,64+b*16+8,0)>>8&255)>128)<<b;XDestroyImage(q);
 if(c!=last){if(last>=0&&ng<65535)G[ng++]=t-lt;last=c;lt=t;}
 if(tk&&s!=ls){L[nl++]=(t-tk)*1000;tk=0;next=t+.15+(rand()%200)/1000.;}
 if(tk&&t-tk>1){miss++;tk=0;next=t+.2;}
 if(!tk){ls=s;if(keys&&t>next&&nl<4000){XTestFakeKeyEvent(d,kc,1,0);XFlush(d);tk=now();rel=tk+.03;}}
 if(rel&&t>rel){XTestFakeKeyEvent(d,kc,0,0);XFlush(d);rel=0;}
 usleep(700);}
printf("{\"at\":[%d,%d],\"waited\":%.1f,\"poll_hz\":%.0f",X,Y,waited,polls/S);
if(ng>5){double f=ng/S;qsort(G,ng,8,cmp);int st=0;for(int k=0;k<ng;k++)st+=G[k]>.05;printf(",\"fps\":%.1f,\"gap_p50\":%.1f,\"gap_p95\":%.1f,\"gaps_over_50ms\":%d",f,G[ng/2]*1e3,G[(int)(ng*.95)]*1e3,st);}
if(nl){qsort(L,nl,8,cmp);printf(",\"keys\":%d,\"miss\":%d,\"lat_p50\":%.1f,\"lat_p95\":%.1f,\"lat_min\":%.1f",nl,miss,L[nl/2],L[(int)(nl*.95)],L[0]);}
printf("}\n");}
