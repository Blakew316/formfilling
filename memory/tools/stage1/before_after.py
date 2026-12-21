# usage: before_after.py <old-export.pdf> <new-export.pdf> <outdir> <new label>
# Renders the lease's signature block (page 6) and initials footer (page 5) from two exports, stacked with labels.
import subprocess, sys, os
from PIL import Image, ImageDraw, ImageFont
old, new, out, label = sys.argv[1:5]
os.makedirs(out, exist_ok=True)
def page(pdf, n, name):
    subprocess.run(['pdftoppm','-r','150','-f',str(n),'-l',str(n),'-png','-singlefile',pdf,f'{out}/{name}'],check=True)
    return Image.open(f'{out}/{name}.png')
def crop(im, box):
    w,h=im.size
    return im.crop((int(box[0]*w),int(box[1]*h),int(box[2]*w),int(box[3]*h)))
def stack(parts, labels, name):
    W=max(p.size[0] for p in parts); pad=44
    H=sum(p.size[1]+pad for p in parts)
    im=Image.new('RGB',(W,H),'white'); dr=ImageDraw.Draw(im)
    font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',26)
    y=0
    for p,l in zip(parts,labels):
        dr.rectangle((0,y,W,y+pad),fill=(20,28,40)); dr.text((14,y+7),l,fill='white',font=font); y+=pad
        im.paste(p,(0,y)); y+=p.size[1]
    im.save(f'{out}/{name}'); print(f'{out}/{name}', im.size)
a=crop(page(old,6,'old-6'),(0,0.68,1,0.93)); b=crop(page(new,6,'new-6'),(0,0.68,1,0.93))
c=crop(page(old,5,'old-5'),(0,0.868,1,0.905)); d=crop(page(new,5,'new-5'),(0,0.868,1,0.905))
stack([a,b],['Live build (98f1368): lease signature block after Step by step with Sign', f'{label}: same walk'],'lease-signature-before-after.png')
stack([c,d],['Live build (98f1368): initials at the foot of the page', label],'lease-initials-before-after.png')
