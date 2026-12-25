import math, json, sys
C=(256,318); R=116; W=62
def pt(a, r=R):
    t=math.radians(a); return (C[0]+r*math.cos(t), C[1]+r*math.sin(t))
def arc(a0,a1,r=R):
    (x0,y0),(x1,y1)=pt(a0,r),pt(a1,r)
    sweep=(a1-a0)%360
    return f"M {x0:.1f} {y0:.1f} A {r} {r} 0 {1 if sweep>180 else 0} 1 {x1:.1f} {y1:.1f}"
def tail(body, a0=-16, a1=-68, n=50):
    outer=[];inner=[]
    for i in range(n+1):
        a=a0+(a1-a0)*i/n
        f=1-i/n
        t=i/n; w=max(1.5,(W/2)*(1-t**1.8)**0.9)
        outer.append(pt(a,R+w)); inner.append(pt(a,R-w))
    pts=outer+inner[::-1]
    d="M "+" L ".join(f"{x:.1f} {y:.1f}" for x,y in pts)+" Z"
    return f'<path d="{d}" fill="{body}"/>'
def svg(bg, body, spot, eye, pupil, tongue, cheek):
    head=(256,104)
    hx,hy=head
    neck_start=pt(-112)
    s=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
       f'<rect width="512" height="512" fill="{bg}"/>',
       # tail taper
       tail(body),
       # body ring + neck in one stroke (no knot where they meet)
       f'<path d="{arc(-18,-112)} C {neck_start[0]+4:.1f} {neck_start[1]-40:.1f}, {hx-6:.1f} {hy+80:.1f}, {hx:.1f} {hy+30:.1f}" stroke="{body}" stroke-width="{W}" stroke-linecap="butt" stroke-linejoin="round" fill="none"/>',
       # spots (habu blotches) only on the ring
       f'<path d="{arc(-14,-100)}" stroke="{spot}" stroke-width="24" stroke-dasharray="16 28" stroke-linecap="round" fill="none"/>',
       # tongue
       f'<path d="M {hx} {hy+62} L {hx} {hy+92} M {hx} {hy+92} L {hx-10} {hy+106} M {hx} {hy+92} L {hx+10} {hy+106}" stroke="{tongue}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
       # head: wide top, narrower chin (habu triangle)
       f'<path d="M {hx-78} {hy-22} C {hx-80} {hy-62}, {hx+80} {hy-62}, {hx+78} {hy-22} C {hx+76} {hy+18}, {hx+34} {hy+66}, {hx} {hy+66} C {hx-34} {hy+66}, {hx-76} {hy+18}, {hx-78} {hy-22} Z" fill="{body}"/>',
       # brow spot
       f'<path d="M {hx-16} {hy-40} L {hx} {hy-30} L {hx+16} {hy-40}" stroke="{spot}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
       # eyes
       f'<circle cx="{hx-36}" cy="{hy-6}" r="19" fill="{eye}"/>', f'<circle cx="{hx+36}" cy="{hy-6}" r="19" fill="{eye}"/>',
       f'<ellipse cx="{hx-33}" cy="{hy-4}" rx="7" ry="12" fill="{pupil}"/>', f'<ellipse cx="{hx+39}" cy="{hy-4}" rx="7" ry="12" fill="{pupil}"/>',
       # nostrils
       f'<circle cx="{hx-10}" cy="{hy+38}" r="3.5" fill="{spot}"/>', f'<circle cx="{hx+10}" cy="{hy+38}" r="3.5" fill="{spot}"/>',
    ]
    if cheek: s+= [f'<circle cx="{hx-58}" cy="{hy+22}" r="9" fill="{cheek}" opacity=".9"/>', f'<circle cx="{hx+58}" cy="{hy+22}" r="9" fill="{cheek}" opacity=".9"/>']
    s.append('</svg>')
    return "\n".join(s)
V={
 "a-dark":   dict(bg="#e6e2d7", body="#35362d", spot="#82837a", eye="#f3f1ee", pupil="#35362d", tongue="#c6292c", cheek=None),
 "b-light":  dict(bg="#35362d", body="#e6e2d7", spot="#c4c1b0", eye="#35362d", pupil="#e6e2d7", tongue="#c6292c", cheek=None),
 "c-green":  dict(bg="#f3f1ee", body="#7bb785", spot="#4f8a5a", eye="#ffffff", pupil="#35362d", tongue="#c6292c", cheek="#e6b08a"),
}
for k,v in V.items(): open(f"./habu-{k}.svg","w").write(svg(**v))
