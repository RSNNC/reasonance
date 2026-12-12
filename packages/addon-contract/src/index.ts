// @reasonance/addon-contract — the stable surface between the IDE (host) and add-ons.
//
// The IDE core and EVERY add-on depend on THIS package, never on each other: it is the seam.
// Contract v0.2 (under validation). Full design: docs/architecture/addon-contract.md.

export * from './manifest';
export * from './tool-spec';
export * from './transport-spec';
export * from './tool-actions';
export * from './host';
export * from './version';
export * from './mock-host';
