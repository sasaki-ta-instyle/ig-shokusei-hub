# Third-party notices

## motion-primitives

Source: https://github.com/ibelick/motion-primitives

The following files were written with reference to the components of motion-primitives,
then rewritten for the ig-motion tokens (no Tailwind, theme tokens, reduced-motion handling):

| ig-motion file | motion-primitives source |
|---|---|
| `TextReveal.tsx` | `components/core/text-effect.tsx` |
| `Group.tsx` | `components/core/animated-group.tsx` |
| `InView.tsx` | `components/core/in-view.tsx` |
| `AnimatedNumber.tsx` | `components/core/animated-number.tsx` |
| `TransitionPanel.tsx` | `components/core/transition-panel.tsx` |
| `Dialog.tsx` | `components/core/dialog.tsx` |
| `Spotlight.tsx` | `components/core/spotlight.tsx` |
| `BorderTrail.tsx` | `components/core/border-trail.tsx` |
| `Shimmer.tsx` | `components/core/text-shimmer.tsx` |

```
MIT License

Copyright (c) 2024 ibelick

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

## Not used

- DavidHDev/react-bits — its license includes the Commons Clause, so no code from it is used.
- Design principles (easing, exit shorter than enter, no `scale(0)`, hover gating) follow
  Emil Kowalski's public writing. They are principles, and no code was copied.
