// THE BROWSER'S FILE PICKER, for every file FreazyKam reads. A tablet needs two things of it:
//  - No list of extensions. iPadOS and Android grey out every file whose extension they do not know,
//    .fkam, .fkset, .gcode and .dxf among them. What a file is, is judged on reading it all the same.
//  - An input that is IN the page: Safari may drop a loose one while the picker is open, and the
//    choice with it.

type Device = Pick<Navigator, 'platform' | 'maxTouchPoints' | 'userAgent'>

/** iPadOS, iOS or Android. An iPad calls itself a Mac, which has no touch screen; Chrome on an
 *  Android tablet asks for desktop sites, and then only `platform` gives it away. */
export const isMobileSystem = (nav: Device = navigator): boolean =>
  /iPhone|iPad|iPod/.test(nav.platform) || /Android/.test(nav.userAgent)
  || (nav.maxTouchPoints > 1 && /^(MacIntel|Linux armv8)/.test(nav.platform))

/** `accept` for a file input: the extensions, or nothing at all where they would hide the file. */
export const acceptFor = (extensions: string, nav: Device = navigator): string => (isMobileSystem(nav) ? '' : extensions)

let open: HTMLInputElement | null = null

/** Ask for one file. Null when none was chosen. `extensions` as in `accept`: '.fkam,.json'. */
export function pickFile(extensions: string): Promise<File | null> {
  return new Promise((resolve) => {
    open?.remove()   // Safari before 16.4 does not say that the last one was cancelled
    const input = open = document.createElement('input')
    const done = (file: File | null) => { input.remove(); if (open === input) open = null; resolve(file) }
    input.type = 'file'
    input.accept = acceptFor(extensions)
    input.style.display = 'none'
    // Closing the picker without choosing fires `cancel`, not `change`.
    input.oncancel = () => done(null)
    input.onchange = () => done(input.files?.[0] ?? null)
    document.body.appendChild(input)
    input.click()
  })
}
