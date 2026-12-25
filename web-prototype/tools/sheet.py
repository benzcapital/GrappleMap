# contact sheet helper: python3 sheet.py out.png cols scale files...
import sys
from PIL import Image
out, cols, scale, *fs = sys.argv[1:]; cols = int(cols); scale = float(scale)
ims = [Image.open(f) for f in fs]; w, h = ims[0].size; w = int(w * scale); h = int(h * scale)
s = Image.new('RGB', (w * cols, h * ((len(ims) + cols - 1) // cols)))
for i, im in enumerate(ims): s.paste(im.resize((w, h)), ((i % cols) * w, (i // cols) * h))
s.save(out)
