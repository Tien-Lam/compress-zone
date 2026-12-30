declare module 'omggif' {
  export class GifReader { constructor(b: Uint8Array); numFrames(): number; decodeAndBlitFrameRGBA(i: number, out: Uint8Array): void }
}
