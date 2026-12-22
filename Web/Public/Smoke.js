// A periodic field lets both currents drift without a seam. Build its wisps
// once, then composite them into the glass before masking any text or video.
function smokeTile(ctx) {
  const size=384, field=new Float32Array(128*128);
  let seed=127;
  for(let i=0;i<field.length;i++) {
    seed=Math.imul(seed,1664525)+1013904223|0;
    field[i]=(seed>>>0)/4294967296;
  }
  function noise(x,y,n) {
    x*=n; y*=n;
    const u=Math.floor(x),v=Math.floor(y);
    let s=x-u,t=y-v;
    s=s*s*(3-2*s); t=t*t*(3-2*t);
    const a=u&(n-1),b=(u+1)&(n-1),c=(v&(n-1))*128,d=((v+1)&(n-1))*128;
    return (field[c+a]*(1-s)+field[c+b]*s)*(1-t)+(field[d+a]*(1-s)+field[d+b]*s)*t;
  }
  const drift=(x,y)=>.58*noise(x,y,4)+.26*noise(x,y,8)+.11*noise(x,y,16)+.05*noise(x,y,32);
  const tile=document.createElement("canvas");
  tile.width=tile.height=size;
  const paint=tile.getContext("2d");
  const frame=paint.createImageData(size,size);
  const pixels=frame.data;
  for(let i=0;i<size*size;i++) {
    const x=(i%size)/size,y=Math.floor(i/size)/size;
    const u=x+.34*drift(x,y),v=y+.32*drift(y+.47,x+.23);
    const gas=drift(u,v);
    const curl=drift(u+.14*gas,v-.2*gas);
    const fine=noise(u+.07*curl,v+.1*gas,64);
    const cloud=Math.abs(curl-.51+.065*(fine-.5));
    const filaments=.52/(1+850*cloud*cloud)+.32/(1+60*cloud*cloud);
    const strength=.12+filaments*(.24+gas);
    const phase=6.283185*noise(x+.24,y-.32,2)+.55*Math.cos(4.27*gas+1.38*curl);
    const teal=.5+.5*Math.cos(phase);
    const rose=.5+.5*Math.sin(phase);
    pixels[4*i]=13+strength*(25+128*rose*(1-.65*teal));
    pixels[4*i+1]=15+strength*(26+98*teal);
    pixels[4*i+2]=36+strength*(118+39*(1-rose));
    pixels[4*i+3]=255;
  }
  paint.putImageData(frame,0,0);
  return ctx.createPattern(tile,"repeat");
}

let clouds;
export function smoke(ctx,x,y,width,height,time,offset=0) {
  clouds??=smokeTile(ctx);
  ctx.save();
  // Source-atop preserves the original opacity, rounded corners and feathered edges.
  ctx.globalCompositeOperation="source-atop";
  ctx.translate(x,y);
  ctx.fillStyle=clouds;
  const m=new DOMMatrix();
  m.translateSelf(offset+time*3.1,-time*4.3).rotateSelf(29).scaleSelf(1.34);
  clouds.setTransform(m);
  ctx.globalAlpha=.66;
  ctx.fillRect(0,0,width,height);
  m.translateSelf(91-time*4.5,145+time*1.6).rotateSelf(-68).scaleSelf(.72);
  clouds.setTransform(m);
  ctx.globalAlpha=.26;
  ctx.fillRect(0,0,width,height);
  ctx.restore();
}
