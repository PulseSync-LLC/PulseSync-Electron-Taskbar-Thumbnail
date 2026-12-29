use std::{mem::size_of, ptr, slice};

use napi::{Error, Result};
use windows_sys::Win32::Graphics::Gdi::{
    CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
};

pub struct Bitmap {
    pub handle: HBITMAP,
    pub width: u32,
    pub height: u32,
    pixels: *mut u8,
}

impl Bitmap {
    pub fn new(width: u32, height: u32) -> Result<Self> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = ptr::null_mut();
        // SAFETY: the caller checked the dimensions and byte count. GDI allocates a top-down DIB.
        let handle = unsafe {
            CreateDIBSection(
                ptr::null_mut(),
                &info,
                DIB_RGB_COLORS,
                &mut pixels,
                ptr::null_mut(),
                0,
            )
        };
        if handle.is_null() {
            return Err(Error::from_reason(format!(
                "CreateDIBSection failed: {}",
                std::io::Error::last_os_error()
            )));
        }
        let bitmap = Self {
            handle,
            width,
            height,
            pixels: pixels.cast(),
        };
        if pixels.is_null() {
            return Err(Error::from_reason(
                "CreateDIBSection returned no pixel data",
            ));
        }
        Ok(bitmap)
    }

    pub fn update(&mut self, data: &[u8], rgba: bool) {
        let length = self.width as usize * self.height as usize * 4;
        // SAFETY: this owner has exclusive access to the live DIB's tightly packed pixels.
        let output = unsafe { slice::from_raw_parts_mut(self.pixels, length) };
        if rgba {
            for (source, target) in data.chunks_exact(4).zip(output.chunks_exact_mut(4)) {
                target.copy_from_slice(&[source[2], source[1], source[0], source[3]]);
            }
        } else {
            output.copy_from_slice(data);
        }
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        // SAFETY: this owner deletes the bitmap once, after all calls using it return.
        unsafe { DeleteObject(self.handle) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_bgra_and_preserves_alpha_on_reuse() {
        let mut bitmap = Bitmap::new(1, 2).unwrap();
        let rgba = [10, 20, 30, 40, 50, 60, 70, 255];
        bitmap.update(&rgba, true);
        // SAFETY: this live 1 × 2 DIB contains exactly eight initialized bytes.
        let first = unsafe { bitmap.pixels.cast::<[u8; 8]>().read() };
        assert_eq!(first, [30, 20, 10, 40, 70, 60, 50, 255]);

        let bgra = [1, 2, 3, 0, 4, 5, 6, 128];
        bitmap.update(&bgra, false);
        // SAFETY: update filled all eight bytes of the same owned DIB.
        let second = unsafe { bitmap.pixels.cast::<[u8; 8]>().read() };
        assert_eq!(second, bgra);
    }
}
