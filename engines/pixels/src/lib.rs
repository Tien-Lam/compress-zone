//! Two small engines behind a plain C interface, so no JavaScript glue is needed.
//! Built twice (see build.sh): `score` gives ssim2.wasm, `quant` gives quant.wasm.

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` and `len` must come from one `alloc` call.
#[no_mangle]
pub unsafe extern "C" fn dealloc(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len));
}

#[cfg(feature = "score")]
mod score {
    use fast_ssim2::{srgb_u8_to_linear, LinearRgbImage, Ssimulacra2Reference, ToLinearRgb};

    struct Rgb<'a>(&'a [u8], usize, usize);
    impl ToLinearRgb for Rgb<'_> {
        fn to_linear_rgb(&self) -> LinearRgbImage {
            let px = self.0.chunks_exact(3);
            LinearRgbImage::new(
                px.map(|p| [srgb_u8_to_linear(p[0]), srgb_u8_to_linear(p[1]), srgb_u8_to_linear(p[2])]).collect(),
                self.1,
                self.2,
            )
        }
    }

    /// Prepares an RGB original. Returns null when the size is not supported.
    #[no_mangle]
    pub unsafe extern "C" fn reference_new(rgb: *const u8, w: usize, h: usize) -> *mut Ssimulacra2Reference {
        let px = std::slice::from_raw_parts(rgb, w * h * 3);
        match Ssimulacra2Reference::new(Rgb(px, w, h)) {
            Ok(r) => Box::into_raw(Box::new(r)),
            Err(_) => std::ptr::null_mut(),
        }
    }

    #[no_mangle]
    pub unsafe extern "C" fn reference_score(r: *const Ssimulacra2Reference, rgb: *const u8) -> f64 {
        let r = &*r;
        let px = std::slice::from_raw_parts(rgb, r.width() * r.height() * 3);
        r.compare(Rgb(px, r.width(), r.height())).unwrap_or(f64::NAN)
    }

    #[no_mangle]
    pub unsafe extern "C" fn reference_free(r: *mut Ssimulacra2Reference) {
        drop(Box::from_raw(r));
    }
}

#[cfg(feature = "quant")]
mod quant {
    use imagequant::{Attributes, RGBA};

    /// Reduces RGBA pixels to a palette. Writes one index per pixel to `out` and up to 256 RGBA
    /// entries to `pal`. Returns the number of colours, or 0 on failure.
    #[no_mangle]
    pub unsafe extern "C" fn quantize(rgba: *const u8, w: usize, h: usize, colours: u32, speed: i32, dither: f32,
                                      out: *mut u8, pal: *mut u8) -> usize {
        let px = std::slice::from_raw_parts(rgba as *const RGBA, w * h);
        let run = || -> Result<usize, imagequant::Error> {
            let mut a = Attributes::new();
            a.set_max_colors(colours)?;
            a.set_speed(speed)?;
            let mut img = a.new_image_borrowed(px, w, h, 0.0)?;
            let mut res = a.quantize(&mut img)?;
            res.set_dithering_level(dither)?;
            let (p, idx) = res.remapped(&mut img)?;
            std::ptr::copy_nonoverlapping(idx.as_ptr(), out, idx.len());
            std::ptr::copy_nonoverlapping(p.as_ptr() as *const u8, pal, p.len() * 4);
            Ok(p.len())
        };
        run().unwrap_or(0)
    }
}
