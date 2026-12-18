"""Writes the AppIcon set from native/Icon/build/*.png (made by render.cjs): iOS 1024 any/dark/tinted, macOS 16-1024."""
import json, os
from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
build = os.path.join(here, 'build')
dest = os.path.join(here, '..', 'SuitUp', 'Assets.xcassets', 'AppIcon.appiconset')
os.makedirs(dest, exist_ok=True)

images = []
# The App Store and OTA installs reject an iOS icon with an alpha channel.
Image.open(os.path.join(build, 'icon-ios.png')).convert('RGB').save(os.path.join(dest, 'ios-1024.png'))
images.append({'filename': 'ios-1024.png', 'idiom': 'universal', 'platform': 'ios', 'size': '1024x1024'})
for look in ('dark', 'tinted'):
    Image.open(os.path.join(build, f'icon-ios-{look}.png')).convert('RGBA').save(os.path.join(dest, f'ios-1024-{look}.png'))
    images.append({'appearances': [{'appearance': 'luminosity', 'value': look}], 'filename': f'ios-1024-{look}.png', 'idiom': 'universal', 'platform': 'ios', 'size': '1024x1024'})

mac = Image.open(os.path.join(build, 'icon-mac.png')).convert('RGBA')
for points in (16, 32, 128, 256, 512):
    for scale in (1, 2):
        px = points * scale
        name = f'mac-{points}@{scale}x.png'
        mac.resize((px, px), Image.LANCZOS).save(os.path.join(dest, name))
        images.append({'filename': name, 'idiom': 'mac', 'scale': f'{scale}x', 'size': f'{points}x{points}'})

with open(os.path.join(dest, 'Contents.json'), 'w') as f:
    json.dump({'images': images, 'info': {'author': 'xcode', 'version': 1}}, f, indent=2)
    f.write('\n')
print('wrote', len(images), 'icons')
