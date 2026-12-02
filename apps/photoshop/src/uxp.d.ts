// Photoshop and UXP modules are loaded at runtime with require().
// Minimal declaration so the panel type-checks without Adobe's type packages.
declare const require: ((name: string) => any) | undefined;
