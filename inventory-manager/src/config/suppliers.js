export function createSupplierConfig(env = process.env) {
  return [
    { id: 'apex', name: env.SUPPLIER_APEX_NAME || 'Apex Supply', url: env.SUPPLIER_APEX_URL || 'http://localhost:4003' },
    { id: 'vanguard', name: env.SUPPLIER_VANGUARD_NAME || 'Vanguard Wholesale', url: env.SUPPLIER_VANGUARD_URL || 'http://localhost:4004' }
  ];
}
