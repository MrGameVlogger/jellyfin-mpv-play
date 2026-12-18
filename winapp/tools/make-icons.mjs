#!/usr/bin/env node
// Regenerates winapp/Assets from the repo SVGs (maintainer tool, macOS only).
//
//   node winapp/tools/make-icons.mjs
//
// Produces:
//   Assets/app.ico        multi-size (16/32/48/256) from images/icon.svg
//   Assets/icon-light.png 256 px from images/icon-light.svg (About window, light theme)
//   Assets/icon-dark.png  256 px from images/icon-dark.svg (About window, dark theme)
//
// Uses qlmanage to rasterize SVG and sips to rescale, both ship with macOS.
// The ICO container embeds PNG blobs directly (supported since Windows Vista).
//
// NOTE: qlmanage renders on an opaque white canvas. Run
// winapp/tools/fix-icon-alpha.ps1 afterwards to flood-fill the white backdrop
// back to transparent (the artwork itself has no background), otherwise the
// icons ship with a white box around the logo.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const outDir = path.join(repoRoot, 'winapp', 'Assets');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-mpv-icons-'));

function renderPng(svgPath, size, outPath) {
    execFileSync('qlmanage', ['-t', '-s', String(size), '-o', tmp, svgPath], {
        stdio: 'pipe',
    });
    const rendered = path.join(tmp, path.basename(svgPath) + '.png');
    execFileSync(
        'sips',
        ['-z', String(size), String(size), rendered, '--out', outPath],
        { stdio: 'pipe' },
    );
    fs.unlinkSync(rendered);
}

function packIco(pngs, outPath) {
    const entries = pngs.map((p) => ({
        buf: fs.readFileSync(p),
        size: Number(path.basename(p).match(/(\d+)\.png$/)[1]),
    }));
    const headerSize = 6 + entries.length * 16;
    let offset = headerSize;
    const header = Buffer.alloc(headerSize);
    header.writeUInt16LE(0, 0); // reserved
    header.writeUInt16LE(1, 2); // type: icon
    header.writeUInt16LE(entries.length, 4);
    entries.forEach((e, i) => {
        const at = 6 + i * 16;
        header.writeUInt8(e.size >= 256 ? 0 : e.size, at); // width (0 = 256)
        header.writeUInt8(e.size >= 256 ? 0 : e.size, at + 1); // height
        header.writeUInt8(0, at + 2); // palette colors
        header.writeUInt8(0, at + 3); // reserved
        header.writeUInt16LE(1, at + 4); // color planes
        header.writeUInt16LE(32, at + 6); // bits per pixel
        header.writeUInt32LE(e.buf.length, at + 8);
        header.writeUInt32LE(offset, at + 12);
        offset += e.buf.length;
    });
    fs.writeFileSync(
        outPath,
        Buffer.concat([header, ...entries.map((e) => e.buf)]),
    );
}

fs.mkdirSync(outDir, { recursive: true });

const icoSizes = [16, 32, 48, 256];
const icoPngs = icoSizes.map((s) => {
    const out = path.join(tmp, `app-${s}.png`);
    renderPng(path.join(repoRoot, 'images', 'icon.svg'), s, out);
    return out;
});
packIco(icoPngs, path.join(outDir, 'app.ico'));

for (const variant of ['light', 'dark']) {
    renderPng(
        path.join(repoRoot, 'images', `icon-${variant}.svg`),
        256,
        path.join(outDir, `icon-${variant}.png`),
    );
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(
    `Wrote app.ico (${icoSizes.join('/')}), icon-light.png, icon-dark.png to ${outDir}`,
);
