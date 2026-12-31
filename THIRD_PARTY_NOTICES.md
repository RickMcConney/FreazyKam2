# Third-Party Notices

FreazyKam includes code ported or adapted from the projects below. Those portions
remain under their original licenses, reproduced here as those licenses require.
They are not covered by the FreazyKam license in `LICENSE.md`.

---

## FreeCAD Adaptive2d

- Source: https://github.com/FreeCAD/FreeCAD (`src/Mod/CAM/libarea/Adaptive.cpp`)
- Used in: `src/cam/adaptiveFC/` (the Adaptive pocket strategy)
- License: GNU Lesser General Public License v2.1 or later. Full text in
  `LICENSES/LGPL-2.1.txt`.

```
Copyright (c) 2018 Kresimir Tusek <kresimir.tusek@gmail.com>

This library is free software; you can redistribute it and/or
modify it under the terms of the GNU Library General Public
License as published by the Free Software Foundation; either
version 2 of the License, or (at your option) any later version.

This library is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Library General Public License for more details.
```

The FreazyKam port in `src/cam/adaptiveFC/` is likewise licensed under the
LGPL-2.1-or-later.

---

## WoodCAM

- Source: https://github.com/danielma89/WoodCam
- Used in: the 3D Profile waterline finishing strategy, common-line cut planning
  (`src/cam/commonLine.ts`) and nesting
- License: MIT (as declared in the project's `package.xml`)

```
MIT License

Copyright (c) Daniel Moura

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## CNC GCode Tools

- Source: https://github.com/jeyeager65/cnc-gcode-tools
- Used in: the 3D simulator's cutter models (`src/three/toolMesh.ts`) and the
  stock-simulation header written into G-code (`src/cam/gcode.ts`)
- License: MIT

```
MIT License

Copyright (c) 2025 CNC GCode Viewer Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## JSPoly and jsbn

- Source: https://github.com/japzi/jspoly, which includes the jsbn library by Tom Wu
- Used in: `src/cam/lib/jspoly.js` (the medial axis behind V-carve, `src/cam/vcarve.ts`)
- License: Boost Software License 1.0 for JSPoly, a translation of Boost.Polygon by
  Ruwan J Egodagamage. jsbn has its own license, below it.

```
Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute,
execute, and transmit the Software, and to prepare derivative works of the
Software, and to permit third-parties to whom the Software is furnished to
do so, all subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer,
must be included in all copies of the Software, in whole or in part, and
all derivative works of the Software, unless such copies or derivative
works are solely in the form of machine-executable object code generated by
a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

```
Copyright (c) 2003-2005  Tom Wu
All Rights Reserved.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS-IS" AND WITHOUT WARRANTY OF ANY KIND,
EXPRESS, IMPLIED OR OTHERWISE, INCLUDING WITHOUT LIMITATION, ANY
WARRANTY OF MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.

IN NO EVENT SHALL TOM WU BE LIABLE FOR ANY SPECIAL, INCIDENTAL,
INDIRECT OR CONSEQUENTIAL DAMAGES OF ANY KIND, OR ANY DAMAGES WHATSOEVER
RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER OR NOT ADVISED OF
THE POSSIBILITY OF DAMAGE, AND ON ANY THEORY OF LIABILITY, ARISING OUT
OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

In addition, the following condition applies:

All redistributions must retain an intact copy of this copyright notice
and disclaimer.
```

---

## Inter and JetBrains Mono (fonts)

- Source: https://github.com/rsms/inter and https://github.com/JetBrains/JetBrainsMono,
  bundled through the `@fontsource/inter` and `@fontsource/jetbrains-mono` packages
- Used in: the app's interface type (`src/main.tsx`)
- License: SIL Open Font License 1.1. Full texts in `LICENSES/OFL-1.1-Inter.txt` and
  `LICENSES/OFL-1.1-JetBrainsMono.txt`.

```
Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)
```

---

## Fonts of the Text tool

- Used in: `public/fonts/`, listed in `src/shapes/fontLibrary.ts`
- License: SIL Open Font License 1.1 for most, Apache License 2.0 or CC0 for a few. The copyright
  and full license of each file are in `public/fonts/LICENSES.txt`, which is served with them.

---

## The MCP server in the desktop app

The desktop app carries the FreazyKam MCP server (`mcp/`) bundled with the npm packages it uses,
among them the Model Context Protocol SDK and `ws`. Their licenses are collected when the app is
built (`desktop/bundle-mcp.js`) and are in the app as `resources/mcp/LICENSES.txt`.
