"""Renders a recording from record.py as an animated GIF.

It replays the output through a small terminal emulator (enough for the CLI and Node's readline:
printable text, line breaks, wrapping, cursor moves and line clearing) and draws each state.
Waits for the model are shortened to --idle seconds; the approval request stays up for up to
4 seconds and the last frame for 6. The command is shown typed at a prompt first.

Usage:
  python3 scripts/demo/render.py RECORDING.json OUT.gif [--command TEXT] [--rows N] [--idle S] [--font PATH]

Needs Python 3.9 or later and Pillow (pip install pillow).
"""
import argparse
import json
import os
import re
import sys

from PIL import Image, ImageDraw, ImageFont

FONTS = ['/System/Library/Fonts/Menlo.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
         '/usr/share/fonts/TTF/DejaVuSansMono.ttf']
LH, PAD, BAR = 21, 22, 30
BG, FG, DIM = (13, 17, 23), (201, 209, 217), (125, 133, 144)
CYAN, YELLOW, GREEN, WHITE = (121, 192, 255), (227, 179, 65), (86, 211, 100), (240, 246, 252)
DOTS = [(255, 95, 86), (255, 189, 46), (39, 201, 63)]
APPROVAL_HOLD, LAST_HOLD = 4.0, 6.0


class Screen:
    """A terminal screen that keeps every line, with a cursor."""

    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.lines = [[]]
        self.r = self.c = 0

    def _line(self):
        while len(self.lines) <= self.r:
            self.lines.append([])
        return self.lines[self.r]

    def put(self, ch):
        if self.c >= self.cols:
            self.r += 1
            self.c = 0
        line = self._line()
        while len(line) < self.c:
            line.append(' ')
        if self.c < len(line):
            line[self.c] = ch
        else:
            line.append(ch)
        self.c += 1

    def csi(self, params, final):
        nums = [int(p) if p.isdigit() else 0 for p in params.split(';')] if params else []
        n = nums[0] if nums else 0
        line = self._line()
        if final == 'G':
            self.c = max(0, (n or 1) - 1)
        elif final == 'K':
            if n == 0:
                del line[self.c:]
            elif n == 2:
                line.clear()
        elif final == 'J':
            if n == 0:
                del line[self.c:]
                del self.lines[self.r + 1:]
            elif n == 2:
                self.lines = [[]]
                self.r = self.c = 0
        elif final == 'A':
            self.r = max(0, self.r - (n or 1))
        elif final == 'B':
            self.r += n or 1
        elif final == 'C':
            self.c += n or 1
        elif final == 'D':
            self.c = max(0, self.c - (n or 1))

    def feed(self, text):
        i = 0
        while i < len(text):
            ch = text[i]
            if ch == '\x1b':
                if i + 1 < len(text) and text[i + 1] == '[':
                    m = re.match(r'\x1b\[([0-9;?]*)([@-~])', text[i:])
                    if m:
                        self.csi(m.group(1).lstrip('?'), m.group(2))
                        i += m.end()
                        continue
                if i + 1 < len(text) and text[i + 1] == ']':
                    end = text.find('\x07', i)
                    i = end + 1 if end != -1 else len(text)
                    continue
                i += 2
                continue
            if ch == '\r':
                self.c = 0
            elif ch == '\n':
                self.r += 1
                self._line()
            elif ch == '\x08':
                self.c = max(0, self.c - 1)
            elif ch >= ' ':
                self.put(ch)
            i += 1

    def visible(self):
        """The last rows of the screen, and the cursor's row within them."""
        text = [''.join(l).rstrip() for l in self.lines]
        last = max(self.r, max((k for k, t in enumerate(text) if t), default=0))
        cursor = min(self.r, self.rows - 1) if last >= self.rows else self.r
        return text[max(0, last - self.rows + 1): last + 1], cursor


def color(line):
    """Colours lines by what the CLI prints (see src/agent/terminal.ts)."""
    s = line.lstrip()
    if s.startswith('$ ') or s.startswith('Preparing the release'):
        return WHITE
    if s.startswith('→'):
        return CYAN
    if s.startswith('Type "yes"'):
        return YELLOW
    if s.startswith('Created the tag'):
        return GREEN
    if re.match(r'^\d+ turns?; tokens:', s):
        return DIM
    return FG


class Painter:
    def __init__(self, font_path, cols, rows):
        self.font = ImageFont.truetype(font_path, 15)
        self.cw = round(self.font.getlength('M'))
        self.w, self.h = cols * self.cw + PAD * 2, rows * LH + PAD * 2 + BAR

    def frame(self, lines, cursor_row, show_cursor=True):
        img = Image.new('RGB', (self.w, self.h), BG)
        d = ImageDraw.Draw(img)
        for k, c in enumerate(DOTS):
            x = PAD + 20 * k
            d.ellipse([x, 12, x + 11, 23], fill=c)
        d.text((self.w // 2, 18), 'release-copilot demo', fill=DIM, font=self.font, anchor='mm')
        top = PAD + BAR
        for k, line in enumerate(lines):
            d.text((PAD, top + k * LH), line, fill=color(line), font=self.font)
        if show_cursor and cursor_row is not None and cursor_row < len(lines):
            x = PAD + len(lines[cursor_row]) * self.cw
            d.rectangle([x + 1, top + cursor_row * LH + 3, x + self.cw - 1, top + cursor_row * LH + LH - 2], fill=DIM)
        return img

    def palette(self, sample):
        """One palette for every frame, so colours do not shift between frames."""
        swatch = Image.new('RGB', (self.w, self.h + 40), BG)
        swatch.paste(sample, (0, 0))
        d = ImageDraw.Draw(swatch)
        for k, c in enumerate([BG, FG, DIM, CYAN, YELLOW, GREEN, WHITE] + DOTS):
            d.rectangle([k * 40, self.h, k * 40 + 39, self.h + 39], fill=c)
        return swatch.quantize(colors=64, method=Image.Quantize.MEDIANCUT)


def main():
    parser = argparse.ArgumentParser(description='Render a record.py recording as an animated GIF.')
    parser.add_argument('recording')
    parser.add_argument('out')
    parser.add_argument('--command', help='the command shown at the prompt (default: the recorded command)')
    parser.add_argument('--rows', type=int, help='visible rows (default: the recording\'s terminal height)')
    parser.add_argument('--idle', type=float, default=1.2, help='longest wait kept, in seconds (default 1.2)')
    parser.add_argument('--font', help='a monospace TrueType font (default: Menlo or DejaVu Sans Mono)')
    args = parser.parse_args()

    rec = json.load(open(args.recording))
    cols, rows = rec['cols'], args.rows or rec['rows']
    shown = args.command or ' '.join(rec['cmd'])
    font = args.font or next((f for f in FONTS if os.path.exists(f)), None)
    if not font:
        sys.exit('render.py: no monospace font found; pass one with --font')
    painter = Painter(font, cols, rows)

    frames, durations = [], []
    typed = '$ '
    for ch in shown:
        typed += ch
        frames.append(painter.frame([typed], 0))
        durations.append(45)
    durations[-1] = 600

    screen = Screen(cols, rows)
    screen.lines = [list('$ ' + shown), []]
    screen.r, screen.c = 1, 0
    chunks = rec['chunks']
    for k, (t, text) in enumerate(chunks):
        screen.feed(text)
        last = k + 1 == len(chunks)
        cap = APPROVAL_HOLD if 'Type "yes"' in text else args.idle
        gap = LAST_HOLD if last else min(chunks[k + 1][0] - t, cap)
        lines, cursor = screen.visible()
        frames.append(painter.frame(lines, cursor, show_cursor=not last))
        durations.append(max(40, int(gap * 1000)))

    merged, merged_durations = [], []
    for f, d in zip(frames, durations):
        if merged and list(f.getdata()) == list(merged[-1].getdata()):
            merged_durations[-1] += d
        else:
            merged.append(f)
            merged_durations.append(d)
    palette = painter.palette(merged[-1])
    quantized = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in merged]
    quantized[0].save(args.out, save_all=True, append_images=quantized[1:], duration=merged_durations,
                      loop=0, optimize=True, disposal=1)
    print(f'{args.out}: {len(merged)} frames, {sum(merged_durations) / 1000:.1f}s, {painter.w}x{painter.h}')


if __name__ == '__main__':
    main()
