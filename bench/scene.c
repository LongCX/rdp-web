// server-side test app: scene <idle|scroll|video>, 1920x1080, draws at 60 fps; key toggles patch at once
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <poll.h>
#ifndef W
#define W 1280
#endif
#ifndef H
#define H 720
#endif
#define BX 200
#define BY 300
static double now(){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec+t.tv_nsec*1e-9;}
Display*d;Window w;GC g;int state=0;
void r(int c,int x,int y,int a,int b){XSetForeground(d,g,c);XFillRectangle(d,w,g,x,y,a,b);}
void patch(){r(state?0xffffff:0,BX+64,BY,64,64);}
int main(int n,char**v){char m=v[1][0];d=XOpenDisplay(0);XSetWindowAttributes a={.override_redirect=1,.background_pixel=0x1e1e1e};
w=XCreateWindow(d,DefaultRootWindow(d),0,0,W,H,0,24,InputOutput,CopyFromParent,CWOverrideRedirect|CWBackPixel,&a);
XSelectInput(d,w,KeyPressMask|ExposureMask);XMapRaised(d,w);XSync(d,0);XSetInputFocus(d,w,RevertToParent,CurrentTime);
g=XCreateGC(d,w,0,0);XSetGraphicsExposures(d,g,0);Pixmap p[16];int np=0,TH=4000;
if(m!='v'){p[0]=XCreatePixmap(d,w,W,TH,24);np=1;XSetForeground(d,g,0x1e1e1e);XFillRectangle(d,p[0],g,0,0,W,TH);
 XFontStruct*f=XLoadQueryFont(d,"9x15");if(f)XSetFont(d,g,f->fid);int col[]={0x569cd6,0xce9178,0x9cdcfe,0x6a9955,0xdcdcaa,0xd4d4d4,0xc586c0};
 const char*t[]={"const","\"hello\"","value","// note","render(ctx)","= 42;","return","if (x > 0) {","}","import","width * height","[i++]"};srand(1);
 for(int y=16;y<TH;y+=18){int x=20+36*(rand()%5);while(x<1700&&rand()%14){const char*s=t[rand()%12];XSetForeground(d,g,col[rand()%7]);XDrawString(d,p[0],g,x,y,s,strlen(s));x+=9*(strlen(s)+1);}}}
else{np=16;unsigned*b=malloc(W*H*4);for(int k=0;k<16;k++){double q=k*2*M_PI/16;for(int y=0;y<H;y++)for(int x=0;x<W;x++){
 int R=128+60*sin(x*.02+q)+50*sin(y*.031-q),G=128+60*sin((x+y)*.017+q)+40*cos(y*.05+q),B=128+90*sin(hypot(x-640,y-360)*.03-q);int z=(rand()&15)-8;
 #define C(u) ((u)<0?0:(u)>255?255:(u))
 b[y*W+x]=C(R+z)<<16|C(G+z)<<8|C(B+z);}XImage*i=XCreateImage(d,DefaultVisual(d,0),24,ZPixmap,0,(char*)b,W,H,32,0);p[k]=XCreatePixmap(d,w,W,H,24);XPutImage(d,p[k],g,i,0,0,0,0,W,H);}}
if(m!='v')XCopyArea(d,p[0],w,g,0,0,W,H,0,0);r(0xff00ff,BX,BY,64,64);patch();XFlush(d);
double t=now();int k=0;struct pollfd pf={ConnectionNumber(d),POLLIN,0};
for(;;){while(XPending(d)){XEvent e;XNextEvent(d,&e);if(e.type==KeyPress){state^=1;patch();XFlush(d);}}
 double q=now();if(q>=t){t+=1/60.;if(q-t>.1)t=q;if(m!='i'){k++;if(m=='s'){int o=(k*6)%(TH-H);XCopyArea(d,p[0],w,g,480,o,W-480,H,480,0);}else XCopyArea(d,p[k%np],w,g,0,0,760,540,520,180);
  for(int i=0;i<8;i++)r((k>>i&1)?0xffffff:0,BX+128+i*16,BY,16,64);}XFlush(d);}
 int ms=(int)((t-now())*1000);poll(&pf,1,ms<0?0:ms);}}
