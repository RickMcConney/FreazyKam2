/** A whole number with a gap every three digits, the app's one way to write rpm and feeds:
 *  18 000. The gap is a no-break space, so a number is never split over two lines. */
export const thousands = (n: number) => Math.round(n).toLocaleString('en-US').replace(/,/g, '\xa0')
