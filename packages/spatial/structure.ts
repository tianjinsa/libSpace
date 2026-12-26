// Wall centre lines in the local coordinates of the corresponding wing.
// The slab, lift openings, stair enclosures and navigation landings share these edges.
export const wallThickness = 0.78
export const inset = wallThickness / 2
export const westCore = {
  stairWall: 15.8,
  stairFront: 20.36,
  hallWall: 28.92,
  officeBack: 24.65,
  cross: 23,
}
export const southCore = {
  stairWall: 175.57,
  outerWall: 189.42,
  front: 162.64,
  back: 178,
}
export const liftWidth = westCore.hallWall - westCore.stairWall - wallThickness
export const liftDepth = southCore.back - southCore.front - wallThickness
export const westLiftX = (westCore.stairWall + westCore.hallWall) / 2
export const southLiftX = southCore.stairWall - inset - liftWidth / 2
export const freightBay = {
  east: 61.11,
  south: 43.75,
  opening: 5,
}
export const wingAngle = Math.PI / 6
export const eastOrigin = { x: 190, y: 1 }
export const eastCore = {
  back: -11.25,
  north: 33,
  shaftX: 161.75,
  shaftY: 38,
}
// Lower cheek wall meets the unrotated plumbing riser at its north-east corner.
export const eastReturn =
  (eastCore.shaftY - eastOrigin.y) * Math.cos(wingAngle) -
  (eastCore.shaftX - eastOrigin.x) * Math.sin(wingAngle)
export const eastLiftY = (eastReturn + eastCore.north) / 2
