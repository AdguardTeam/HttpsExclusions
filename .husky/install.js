// Do not initialize Husky in CI environments.
if (process.env.CI === 'true') {
    process.exit(0);
}

// This file is CommonJS, so the dynamic import is wrapped to avoid top-level await.
(async () => {
    const husky = (await import('husky')).default;
    husky();
})();
