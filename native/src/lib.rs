#![cfg(target_os = "windows")]

mod bitmap;
mod cache;
mod dwm;
mod taskbar;

use napi::{bindgen_prelude::Buffer, Env, Error, Result, Status};
use napi_derive::napi;
use windows_sys::Win32::Foundation::HWND;

// Only the Node-API host initializes an environment. Rust unit tests have none.
#[cfg(not(test))]
#[napi(module_exports)]
fn initialize(env: Env) -> Result<()> {
    cache::initialize(env)
}

fn window_handle(handle: &Buffer) -> Result<HWND> {
    let bytes = handle
        .as_ref()
        .try_into()
        .map_err(|_| Error::new(Status::InvalidArg, "Expected a pointer-sized HWND buffer"))?;
    let hwnd = usize::from_ne_bytes(bytes) as HWND;
    if hwnd.is_null() {
        return Err(Error::new(Status::InvalidArg, "HWND cannot be null"));
    }
    Ok(hwnd)
}

fn dimension(value: f64) -> Result<u32> {
    if !value.is_finite() || value.fract() != 0.0 || !(1.0..=f64::from(u16::MAX)).contains(&value) {
        return Err(Error::new(
            Status::InvalidArg,
            "Thumbnail dimensions must be integers between 1 and 65535",
        ));
    }
    Ok(value as u32)
}

#[napi(strict)]
pub fn enable(handle: Buffer) -> Result<()> {
    dwm::enable(window_handle(&handle)?)
}

#[napi(strict)]
pub fn invalidate(handle: Buffer) -> Result<()> {
    dwm::invalidate(window_handle(&handle)?)
}

#[napi(strict, js_name = "registerTab")]
pub fn register_tab(tab_handle: Buffer, main_handle: Buffer) -> Result<()> {
    taskbar::register(window_handle(&tab_handle)?, window_handle(&main_handle)?)
}

#[napi(strict, js_name = "unregisterTab")]
pub fn unregister_tab(tab_handle: Buffer) -> Result<()> {
    taskbar::unregister(window_handle(&tab_handle)?)
}

#[napi(js_name = "taskbarButtonCreatedMessage")]
pub fn taskbar_button_created_message() -> Result<u32> {
    taskbar::button_created_message()
}

#[napi(strict, js_name = "setRaw")]
pub fn set_raw(
    env: Env,
    handle: Buffer,
    pixels: Buffer,
    width: f64,
    height: f64,
    rgba: bool,
) -> Result<()> {
    let hwnd = window_handle(&handle)?;
    let width = dimension(width)?;
    let height = dimension(height)?;
    let length = u64::from(width) * u64::from(height) * 4;
    if length > u64::from(u32::MAX) || length != pixels.len() as u64 {
        return Err(Error::new(
            Status::InvalidArg,
            "Expected width * height * 4 bytes within the GDI bitmap size limit",
        ));
    }
    cache::thumbnail(env, hwnd, &pixels, width, height, rgba)
}

#[napi(strict)]
pub fn clear(env: Env, handle: Buffer) -> Result<()> {
    let hwnd = window_handle(&handle)?;
    cache::release(env, hwnd);
    dwm::disable(hwnd)
}

#[napi(strict)]
pub fn release(env: Env, handle: Buffer) -> Result<()> {
    cache::release(env, window_handle(&handle)?);
    Ok(())
}
