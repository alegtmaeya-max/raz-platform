// Server-only rollout switch. Keep unset on the M2 acceptance deployment.
export function productModulesEnabled() { return process.env.RAZ_PRODUCT_MODULES_ENABLED === 'true'; }
