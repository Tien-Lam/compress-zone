/** Every word the app shows, apart from the reasons the engines give. */
import type { Kind } from '../core/inspect.ts';
import type { Badge, Mode } from '../engines/types.ts';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(b < 9.95e6 ? 1 : 0)} MB` : b >= 1000 ? `${Math.round(b / 1000)} KB` : `${b} bytes`);
/** For limits: never rounds a file over the limit down to it. */
export const exactSize = (b: number) => (b >= 1e6 ? `${(Math.ceil(b / 1e4) / 100).toString()} MB` : b >= 1000 ? `${(Math.ceil(b / 100) / 10).toString()} KB` : `${b} bytes`);

export const text = {
  title: 'Make photos, videos, PDFs and GIFs smaller',
  privacy: 'Files stay on this device. Nothing is uploaded.',
  choose: 'Choose files',
  drop: 'or drop them here',
  addMore: 'Add more files',
  types: 'JPEG, PNG, WebP, GIF, PDF, MP4, MOV and WebM.',
  iosHint: 'Your iPhone may hand over a converted copy of a photo or video. Sizes are compared with the copy this page gets.',

  settings: 'How to compress',
  modes: {
    recommended: { name: 'Recommended', says: 'Smaller, and checked against your original' },
    limit: { name: 'Under a size limit', says: 'You choose the size' },
    exact: { name: 'No change', says: 'Every pixel and page looks the same, so photos save little and videos nothing' },
    custom: { name: 'My settings', says: 'You choose the quality and size for each type' },
  } satisfies Record<Mode, { name: string; says: string }>,
  modeOrder: ['recommended', 'limit', 'exact', 'custom'] as Mode[],
  effect: { photo: 'Photos: usually a third to a half smaller', png: 'Screenshots: usually about half the size', webp: 'WebP: depends on how it was saved', gif: 'GIFs: usually 10 to 50% smaller', pdf: 'PDFs: usually 5 to 40% smaller, more with large photos', video: 'Videos: often 30 to 60% smaller. Some clips and browsers cannot do better than the original' },
  limitFor: { picture: 'Largest size for each picture', gif: 'Largest size for each GIF', pdf: 'Largest size for each PDF', video: 'Largest size for each video' },
  otherSize: 'Other size', unit: 'Unit',
  badLimit: 'Type a size above zero',
  removePrivate: 'Remove location and camera data',
  removePrivateHint: 'Also removes captions, comments and the moving part of motion photos. The date, rotation and colours stay.',
  gifToVideo: 'Save GIFs as MP4 video', gifToVideoHint: 'Usually much smaller. A video may not start or repeat by itself everywhere.',

  zip: { trying: 'Checking whether a ZIP would make it smaller', useless: 'A ZIP would not make it much smaller either.', save: 'Save as ZIP', ready: (k: number) => `A ZIP is offered for ${n(k, 'file')}.`,
    offer: (a: number, b: number) => `Put it in a ZIP instead? That is ${Math.floor(Math.min(99, 100 - (100 * b) / a))}% smaller, ${size(a)} to ${size(b)}. The file inside stays exactly the same.`,
    keepsData: 'Any location or camera data in the file stays in the ZIP.' },
  sharedIn: (k: number) => `${n(k, 'file')} shared from another app`,
  sharedLost: 'The shared files did not arrive. Choose them here instead.',

  start: (k: number) => `Compress ${n(k, 'file')}`,
  again: (k: number) => `Compress ${n(k, 'file')} again`,
  stopAll: 'Stop all', clear: 'Remove all files',
  saveAll: (k: number) => `Save all ${k} as a ZIP`, shareAll: 'Share all', zipping: 'Making the ZIP',
  save: 'Save', share: 'Share', compare: 'Compare', stop: 'Stop', remove: 'Remove', retry: 'Try again', details: 'Details', unlock: 'Open', password: 'Password',
  forFile: (what: string, name: string) => `${what}: ${name}`,

  looking: 'Looking at the file', ready: 'Ready', waiting: 'Waiting', working: 'Working', stopped: 'Stopped',
  seconds: (s: number) => `${s} s`,
  smaller: (p: number) => `${p}% smaller`, same: 'Same size',
  fromTo: (a: number, b: number) => `${size(a)} to ${size(b)}`,
  fits: (b: number, limit: number) => `${exactSize(b)}, under your ${exactSize(limit)} limit`,
  over: (b: number, limit: number) => `Could not get under ${exactSize(limit)}. The smallest that still looks acceptable is ${exactSize(b)}.`,
  overKept: (limit: number) => `Could not get under ${exactSize(limit)}, so nothing was changed.`,
  tipOver: { picture: 'Try cropping it, or raise the limit.', gif: 'Try a shorter animation, or raise the limit.', pdf: 'Try splitting it or leaving pages out, or raise the limit.', video: 'Try a shorter clip, or raise the limit.' },
  tipSmaller: 'If you need it smaller, use “Under a size limit”.',
  reduced: (from: string, to: string) => `Reduced from ${from} to ${to} pixels`,
  leftOut: (l: string[]) => `Left out: ${l.join('; ')}`,
  removed: 'No location or camera data in this file',
  removedPdf: 'No location or camera data in its photos, no author or program names, and no names on comments. What the pages say was not changed.',
  fontParts: 'Font parts that PDF readers never use were left out. Editing the text in another program may need the original.',
  stillLocked: 'It still opens with the same password.',
  beforeRemoval: 'Made before you chose to remove location and camera data. Compress it again to remove them.',
  hasLocation: 'Contains a location',
  frames: (k: number) => n(k, 'frame'),

  length: (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`,
  codecChanged: 'Saved in the older H.264 format, because this browser cannot make HEVC. It plays everywhere.',
  converted: 'Converted to MP4. It may not start or repeat by itself everywhere.',

  badge: {
    'No change': 'Every pixel is identical to your original.',
    'Looks the same': 'Differences are very hard to see at normal size. Checked on sample areas.',
    'High quality': 'Very good quality. Small differences are possible. Checked on sample areas.',
    'Visible quality loss': 'You will probably see the difference. Compare before you use it.',
    'Original kept': 'You get your file back untouched.',
  } satisfies Record<Badge, string>,
  attachmentsKept: 'The files attached to this PDF were not searched. They may still hold private data.',
  grew: 'Slightly larger, because taking the data out meant writing the file again.',
  sameLook: 'Every page looks exactly like your original.',
  score: (s: number) => `Quality score ${s.toFixed(0)} of 100, on the weakest area checked`,
  scoreVideo: (s: number, low: number) => `Quality score ${s.toFixed(0)} of 100 on average, and ${low.toFixed(0)} for the weakest frames checked`,
  settingsUsed: (s: string) => `Settings: ${s}`,
  took: (s: number) => `Took ${s < 10 ? s.toFixed(1) : Math.round(s)} seconds`,
  noChangeSize: (b: number) => `Without any change it would be ${size(b)}`,

  note: {
    firefox: 'Firefox often cannot make a video smaller without visible loss, and then keeps the original. Chrome, Edge or Safari usually do better.',
    hdrVideo: 'HDR video cannot be made smaller yet, so its size and quality stay as they are.', videoLimit: 'To fit the limit, the video may be made smaller in pixels.', slowVideo: 'A long video. Keep this page open until it is done.',
    hdr: 'To fit the limit, the HDR layer may be left out.', motion: 'To fit the limit, the moving part of this photo may be left out.',
    dimensions: 'To fit the limit, the picture may be made smaller in pixels.',
    animatedPng: 'Animated PNGs are only shrunk without change.', slow: 'A large animation. This can take a minute or more.',
    pdfDpi: 'Photos sharper than 300 DPI are reduced to 200 DPI, which can show when zoomed in or printed large. My settings can turn that off.', pdfLimit: 'To fit the limit, the photos may lose detail. Text stays as it is.', signed: 'This PDF looks digitally signed. A signed PDF is left as it is, because any change would break the signature.',
  },
  refused: {
    type: (k: Kind) => (k === 'mkv' ? 'MKV video is not supported yet.' : k === 'heic' ? 'HEIC and AVIF are not supported yet.' : 'This type of file is not supported yet.'),
    animatedWebp: 'Animated WebP is not supported yet.', empty: 'This file is empty.',
    damaged: (why: string) => `This file could not be read. ${why}.`,
    phonePixels: (mp: number) => `Too large for a phone for now: ${mp} megapixels. It should work on a computer.`,
    noEncoder: 'This browser cannot make videos smaller. Use Chrome or Edge, or Safari 26 or newer.',
    videoBytes: (most: number) => `Too large. Videos can be up to ${size(most)} for now.`, phoneVideoBytes: (most: number) => `Too large for a phone for now. Videos can be up to ${size(most)} here. It should work on a computer.`,
    bytes: (most: number) => `Too large. PDFs can be up to ${size(most)} for now.`, phoneBytes: (most: number) => `Too large for a phone for now. PDFs can be up to ${size(most)} here. It should work on a computer.`,
    pixels: (mp: number) => `Too large: ${mp} megapixels.`,
    phoneGif: 'This animation is too large for a phone for now. It should work on a computer.',
  },

  compareTitle: 'Compare', original: 'Original', result: 'Compressed', close: 'Close', slider: 'Move between the original and the compressed picture',
  zoom: { fit: 'Fit', one: '100%', two: '200%' }, compareTooBig: 'This picture is too large to compare on this device.',
  play: 'Play', pause: 'Pause', moment: 'Moment in the video', cannotPlay: 'This browser cannot play this video, so it cannot be compared here.',
  drawing: 'Drawing the page', page: (p: number, all: number) => `Page ${p} of ${all}`, before: 'Previous page', after: 'Next page',

  progress: (done: number, all: number) => `${done} of ${n(all, 'file')} finished`,
  finished: (saved: number, bytes: number, locked: number, failed: number) => (saved > 0 ? `Finished. ${size(saved)} saved, ${size(bytes)} left.` : 'Finished.') + (locked ? ` ${n(locked, 'PDF')} ${locked === 1 ? 'needs its' : 'need their'} password.` : '') + (failed ? ` ${n(failed, 'file')} could not be compressed.` : ''),
  cannot: (k: number) => `${n(k, 'file')} cannot be compressed here. The reason is beside each one.`,
  added: (k: number) => `${n(k, 'file')} added`,

  offline: { get: (b: number) => `Make available offline (${size(b)})`, getting: (p: number) => `Downloading, ${p}%`, ready: 'Works offline', failed: 'The download stopped. Try again.', lost: (b: number) => `Part of the offline copy is missing. Download it (${size(b)})` },
  replaced: 'Compress Zone was updated while this page was open. Save your finished files, then reload the page and add the others again',
  install: 'Install app', update: 'A new version is ready.', updateLoses: 'Updating empties this list, so save your files first.', updateNow: 'Update now',
  crashed: (what: string) => `This page closed while working on ${what}. It may have run out of memory. Try that file alone, or on a computer.`,
  source: 'Source code', licences: 'Licences', testPage: 'Test page', report: 'Report a problem',
  reportTitle: 'Report a problem', reportSays: 'These technical details can help. They hold no file names and no pictures. Copy them, then paste them into the report if you are happy to share them.',
  copy: 'Copy details', copied: 'Copied', openReport: 'Open the report page', reportNote: 'The report page is on GitHub, where reports are public.',
};
