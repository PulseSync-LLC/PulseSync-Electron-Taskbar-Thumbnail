use std::mem::size_of;

use napi::{Error, Result};
use windows_sys::Win32::{
    Foundation::HWND,
    Graphics::{
        Dwm::{
            DwmInvalidateIconicBitmaps, DwmSetIconicThumbnail, DwmSetWindowAttribute,
            DWMWA_FORCE_ICONIC_REPRESENTATION, DWMWA_HAS_ICONIC_BITMAP,
        },
        Gdi::HBITMAP,
    },
};

fn check(operation: &str, hr: i32) -> Result<()> {
    if hr < 0 {
        return Err(Error::from_reason(format!(
            "{operation} failed (HRESULT 0x{hr:08X})"
        )));
    }
    Ok(())
}

fn set_flag(hwnd: HWND, attribute: i32, name: &str, enabled: bool) -> Result<()> {
    let value = i32::from(enabled);
    // SAFETY: DWM validates the window and reads the BOOL synchronously.
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            attribute as u32,
            (&value as *const i32).cast(),
            size_of::<i32>() as u32,
        )
    };
    check(name, hr)
}

fn force_representation(hwnd: HWND, enabled: bool) -> Result<()> {
    set_flag(
        hwnd,
        DWMWA_FORCE_ICONIC_REPRESENTATION,
        "DwmSetWindowAttribute(DWMWA_FORCE_ICONIC_REPRESENTATION)",
        enabled,
    )
}

fn has_bitmap(hwnd: HWND, enabled: bool) -> Result<()> {
    set_flag(
        hwnd,
        DWMWA_HAS_ICONIC_BITMAP,
        "DwmSetWindowAttribute(DWMWA_HAS_ICONIC_BITMAP)",
        enabled,
    )
}

pub fn enable(hwnd: HWND) -> Result<()> {
    force_representation(hwnd, true)?;
    if let Err(error) = has_bitmap(hwnd, true) {
        if let Err(rollback) = force_representation(hwnd, false) {
            return Err(Error::from_reason(format!(
                "{error}; rollback failed: {rollback}"
            )));
        }
        return Err(error);
    }
    Ok(())
}

pub fn disable(hwnd: HWND) -> Result<()> {
    let bitmap = has_bitmap(hwnd, false);
    let representation = force_representation(hwnd, false);
    bitmap.and(representation)
}

pub fn invalidate(hwnd: HWND) -> Result<()> {
    // SAFETY: DWM validates the window handle.
    check("DwmInvalidateIconicBitmaps", unsafe {
        DwmInvalidateIconicBitmaps(hwnd)
    })
}

pub fn thumbnail(hwnd: HWND, bitmap: HBITMAP) -> Result<()> {
    // SAFETY: the caller keeps the bitmap alive throughout the synchronous call.
    check("DwmSetIconicThumbnail", unsafe {
        DwmSetIconicThumbnail(hwnd, bitmap, 0)
    })
}
