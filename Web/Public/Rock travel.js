import transfer from "./Shared/Transfer.js";

// Travel is evaluated on the existing point stream. A grain belongs to
// exactly one pass: bonded surface, free flight, or transfer. Its collision
// record and its final material coordinates never move with the UI.
export const rockTravelVertex = `
${transfer}
uniform vec4 passage;    // Dock in CSS pixels, signed phase, side or menu type
uniform vec4 specimen;   // Center in CSS pixels, pixels per unit, display scale

bool moveGrain(inout vec4 color, vec4 projected, bool freePoint) {
    vec2 local=projected.xy*vec2(1.,-1.)*StrikeExtent(rockSpin.w);
    vec2 home=specimen.xy+local*specimen.z;
    vec2 dock=passage.xy;
    vec2 direction=dock-specimen.xy;
    float distanceToWell=max(1.,length(direction));
    vec2 axis=direction/distanceToWell;
    vec2 lateral=vec2(axis.y,-axis.x);
    float phase=abs(passage.z);
    float spin=sign(passage.w);
    uint bits=(uint(gl_VertexID)+1u)*0x9e3779b9u;
    bits=(bits^(bits>>16u))*0x7feb352du;
    bits^=bits>>15u;
    vec2 seed=vec2(bits & 65535u,bits>>16u)/65535.;
    // Break the nearest rim loose first, with interleaved veins behind it.
    float rim=clamp(.48-.53*dot(local,axis),0.,1.);
    float delay=.29*rim+.18*seed.x;
    float arrival=.98-.13*seed.y;
    if(abs(passage.w)<1.5) {
        // Stagger the short crossing so the leading grains reach the well
        // while the far edge is still attached to the specimen.
        delay=.34*rim+.17*seed.x+.11*seed.y;
        arrival=delay+.36+.03*(1.-seed.y);
    }
    float u=clamp((phase-delay)/(arrival-delay),0.,1.);
    bool traveling=u>0.;
    bool field=fieldView.z>0.;
    if (!traveling) {
        if(field && !freePoint) gl_Position=vec4(3.,3.,0.,1.);
        return field && !freePoint;
    }
    if (!field || u>=1. || any(greaterThan(abs((home*specimen.w)/fieldSize-.5),vec2(.52)))) {
        gl_Position=vec4(3.,3.,0.,1.);
        return true;
    }
    float t=u*u*(3.-2.*u);
    float sweep=4.*t*(1.-t);
    vec2 at;
    if(abs(passage.w)>1.5) {
        // Follow the very same funnel as the Games mask and page portals.
        float route=sign(passage.z)*(.18*seed.x+u*.82);
        at=Transfer(home,dock,route,seed.x,spin);
    } else {
        // Sweep around the label and enter the near rim. The new material
        // winds out of the opposing aperture with the opposite handedness.
        at=mix(specimen.xy,dock,t)+local*specimen.z*(1.-t)*(1.-.6*t);
        at+=lateral*(sweep*spin*min(74.,.27*distanceToWell));
    }
    float twist=sign(passage.z)*spin*(t*7.7+floor(3.*seed.x)*2.0944);
    float width=min(27.,distanceToWell*.095)*sweep;
    at+=width*(lateral*(cos(twist)*(.4+.56*seed.y)+.4*(seed.x-.5))
          +axis*sin(twist)*(.28+.33*seed.y));
    if(length(at-dock)<5.5) {
        gl_Position=vec4(3.,3.,0.,1.);
        return true;
    }
    gl_Position=vec4(at*specimen.w/fieldSize*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
    float bright=smoothstep(.957,1.,seed.y);
    gl_PointSize=clamp(specimen.w*(1.+.65*bright),1.,2.8);
    vec3 stream=mix(vec3(.39,.75,1.),vec3(.75,.55,1.),seed.x);
    if(abs(passage.w)<1.5 && spin<0.) stream=mix(vec3(1.,.51,.19),vec3(1.,.89,.59),seed.x);
    float ion=smoothstep(.0,.45,u);
    color.rgb=mix(color.rgb,stream*(.49+.44*seed.y+.55*bright),ion);
    float opacity=mix(.19,.012,smoothstep(.0,.55,u))+.64*bright;
    color.a*=min(1.,opacity*(freePoint?1.:clamp(specimen.z/100.,.45,1.8)));
    return true;
}
`;
