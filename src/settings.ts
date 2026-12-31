/** Every target, floor and budget in one place. The plan (docs/plan.md, section 3 and 4) explains each value. */
export const KB = 1000;
export const MB = 1000 * KB;

export const settings = {
  /** SSIMULACRA2 pass marks for Recommended mode. */
  target: { image: 85, strict: 90, pdfImage: 85, gif: 85, videoAverage: 70, videoP10: 65 },
  /** At or above `high` a size-limit result is "High quality"; below it, "Visible quality loss". */
  badge: { looksSame: 85, high: 70 },
  /** Recommended must save this much more of the original than "No change" does, or "No change" wins. */
  minExtraSaving: 0.05,
  /** For settings chosen by hand: how far the engines may go. */
  custom: { minJpegQuality: 10, videoP10Below: 5, videoSteps: 6, limitMs: 60_000 },
  /** The page ends a job that is still running after `job`, or a video that reports nothing for `silence`. */
  hardStop: { jobMs: 240_000, silenceMs: 180_000, inspectMs: 20_000 },
  crops: { size: 512, count: 4, align: 16, wholeBelowPixels: 1_000_000 },
  image: { maxSteps: 6, retryQualityStep: 4, minQuality: 30, maxQuality: 97, hardLimitMs: 30_000, maxPixels: 100e6, memoryBudget: 300 * MB,
    /** When Recommended saves more than this, the lossless route is not even tried. */
    skipExactAbove: 0.3 },
  /** When Recommended saves more than this, the lossless route is not even tried. */
  png: { skipExactAbove: 0.4 },
  /** The one filter used whenever pixels are reduced. */
  shrinkFilter: 'lanczos3' as const,
  pdf: { reduceAboveDpi: 300, reduceToDpi: 200, damageLimit: 5, damageRenderDpi: 200, damageBlock: 8, minImageBytes: 5 * KB, minImageSaving: 0.05,
    /** Packing a part again must save this share of it. Parts larger than `maxRepackBytes` stay packed as they are. */
    minRepack: 0.01, maxRepackBytes: 80 * MB, maxScanPixels: 80e6, maxStreamBytes: 256 * MB, repackMs: 25_000, maxRenderSide: 4096, compareDpi: 200, maxCompareSide: 3000, limitMs: 120_000,
    /** How long one page may take to draw, or a file to open for drawing, before it is started afresh. */
    drawMs: 40_000,
    maxDrawingBytes: 50 * MB, maxFileBytes: 100 * MB, maxPixels: 100e6, maxPicturePixels: 25e6,
    /** Steps for "Under a size limit", from gentlest to strongest. */
    limitLevels: [[300, 85], [200, 80], [200, 65], [150, 65], [150, 45], [120, 45], [100, 40], [100, 25]] as [dpi: number, quality: number][] },
  video: { askAgainMs: 2_000, tryOutMs: 10_000, stallMs: 20_000, sections: 3, sectionSeconds: 2, /** Enough where every frame gets the same quality, because no bitrate has to settle first. */ steadySeconds: 1, /** Larger frames are scored on one area each. */ wholeBelowPixels: 400_000, framesPerSection: 10, maxSteps: 4, startFactor: 0.6, limitGain: 1, stopAboveOriginal: 0.9, minSaving: 0.1, oddFrame: 60,
    /** After this long, the best setting found so far is used. */
    chooseMs: 40_000,
    /** Trials use the hardest parts, so they say too much about the size. Only a prediction this far over the most that is worth it ends the job at once. */
    sureTooBig: 1.4,
    /** Under a size limit, a file that leaves room is made a second time, unless making it took longer than this. */
    refillMs: 45_000,
    /** This far above the lowest score allowed, a picture is good enough not to try fewer pixels. */
    clearlyFine: 10,
    /** Results expected to be smaller than this are always made in memory. */
    smallBytes: 50 * MB, smallBytesPhone: 30 * MB,
    /** Longest result to hold in memory, where the browser has no private storage. */
    memoryBytes: 500 * MB, memoryBytesPhone: 150 * MB, maxFileBytes: 4000 * MB, maxFileBytesPhone: 500 * MB,
    /** A result that was removed is deleted after this long, in case it is still being saved. */
    discardMs: 120_000 },
  /** Colour tolerance is a weighted squared distance; see core/gif.ts. */
  gif: { /** Large animations need it: one that stopped at 17% smaller after 30 seconds reached 69% with more time. */ limitMs: 90_000, maxPixels: 25e6, maxTotalPixels: 200e6, first: 150, maxSteps: 6, frames: 8, wholeBelowPixels: 512 * 512 },
  /** How the app shares out the device. Phones get one job at a time and smaller limits, because no real phone has been measured yet. */
  app: { maxJobs: 4, memoryBudget: 1500 * MB, phone: { maxPdfBytes: 40 * MB, maxPixels: 24e6, /** All frames together. For 75 million we counted 449 MB on a computer, and the frames held for the check come on top. Up to eight are whole at once, so one frame has a limit too. */ maxGifPixels: 80e6, maxGifFrame: 4e6, /** Clips of 3 to 5 million pixels take 11 to 20 seconds on a computer. */ slowGifPixels: 3e6, maxComparePixels: 24e6 }, slowGifPixels: 40e6, /** Seconds times pixels. One minute of full HD. */ slowVideo: 60 * 1920 * 1080, maxComparePixels: 100e6 },
  /** For types without an engine: a ZIP is offered when it saves at least this share. */
  zip: { minSaving: 0.05, maxBytes: 500 * MB, maxBytesPhone: 100 * MB },
  sizeLimit: {
    floorScore: 50,
    /** After this long, a picture or GIF goes straight to its smallest allowed size. */
    limitMs: 60_000,
    minLongSide: 800,
    minPdfDpi: 100,
    minGifWidth: 240,
    minVideoShortSide: 360,
    oneTap: {
      image: [20 * KB, 50 * KB, 100 * KB, 200 * KB, 1 * MB],
      pdf: [100 * KB, 200 * KB, 500 * KB, 1 * MB, 2 * MB, 5 * MB],
      gif: [1 * MB, 5 * MB, 10 * MB, 20 * MB],
      video: [10 * MB, 20 * MB, 50 * MB, 100 * MB],
    },
  },
};
