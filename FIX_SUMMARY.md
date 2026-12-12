# Montreal 3D Diorama - Bug Fixes Summary

## Reported Issues
1. **Clouds appearing wrong relative to river water** — "como se nuvens estivessem abaixo do rio e sobre a cidade"
2. **Graphical "flashes" moving along the side of the map** — "no sentido da rua"

## Fixes Applied in `public/diorama.html`

### Fix 1: Clouds below river (lines 5837-5839)
**Problem:** Clouds positioned with x range ±110 and z range ±62 extended beyond board bounds (|x|≤96, |z|≤65), causing them to visually intersect the map edge and appear "below the river."

**Change:** Reduced cloud initial position ranges:
- `c.position.set(rr(-110, 110), rr(30, 40), rr(-62, 62))` → `c.position.set(rr(-90, 90), rr(30, 45), rr(-55, 55))`
- Clouds now stay well within the board with margin
- Y range slightly increased to 30-45 for better separation from water
- Existing wind-driven wrapping (±125/±70) remains as safety net

### Fix 2: Moving flashes along map edge (after line 5593)
**Problem:** Boat paths (e.g., "Cargo Laurentien") extend to lat/lon coordinates converting to Three.js positions outside board bounds (e.g., x ≈ -104.85, outside |x|≤96). Off-board boats created visual "flashes" moving along the map side.

**Change:** Added position clamping in `updateBoats()` function:
```javascript
b.pos.x = Math.max(-96, Math.min(96, b.pos.x));
b.pos.z = Math.max(-65, Math.min(65, b.pos.z));
```
- Clamps boat positions to board bounds after each curve point evaluation
- Eliminates off-board boat positions that caused moving flashes
- Boats that reach board edges now stop at the boundary rather than flashing off-screen

### Cleanup
- Deleted `public/debug.html` (temporary debug copy exposing `window.__dbg`)

## Files Modified
- `public/diorama.html` — two targeted fixes (cloud positions + boat position clamping)

## Verification Status
Both fixes are applied and the temporary debug file has been removed. The changes are minimal and targeted, addressing only the reported issues without affecting other parts of the diorama.