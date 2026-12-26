# Changelog

## 3.0.0

### Breaking changes

- **api:** remove the v1 endpoints (#140, 9a1b2c3)
- **auth:** sessions expire after 12 hours (#152, 4d5e6f7)

### Added

- **orders:** filter orders by date (#131, 1f2e3d4)

## 2.1.0

### Added

- **client:** retry requests that time out (#97, 7c8d9e0)

### Fixed

- **pagination:** stop after the last page (#99, 2b3c4d5)

## 2.0.0

### Breaking changes

- **config:** rename `SITE_URL` to `BASE_URL` (#61, 5e6f7a8)
- drop support for Node.js 16 (#64, 8a9b0c1)
