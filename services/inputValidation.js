function pickTrimmedStrings(input, allowedFields) {
    return Object.fromEntries(
        Object.entries(input)
            .filter(([key, value]) => allowedFields.includes(key) && typeof value === 'string')
            .map(([key, value]) => [key, value.trim()])
    );
}

const PRODUCT_TYPES = Object.freeze({
    RETURNABLE: 'Returnable',
    NON_RETURNABLE: 'Non-returnable',
});
const ADMIN_ROLE_FILTERS = Object.freeze(['all', 'hr', 'employee']);
const ASSET_STATUS_FILTERS = Object.freeze(['available', 'unavailable', 'all']);
const ADMIN_REQUEST_STATUS_FILTERS = Object.freeze(['all', 'pending', 'approved', 'rejected', 'returned', 'cancelled']);
const MANAGEABLE_USER_ROLES = Object.freeze(['hr', 'employee']);
const USER_STATUS_FILTERS = Object.freeze(['active', 'inactive']);

function normalizeProductType(value) {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase();
    if (normalized === PRODUCT_TYPES.RETURNABLE.toLowerCase()) return PRODUCT_TYPES.RETURNABLE;
    if (normalized === PRODUCT_TYPES.NON_RETURNABLE.toLowerCase()) return PRODUCT_TYPES.NON_RETURNABLE;
    return null;
}

function validateAssetInput(body, { partial = false } = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { error: 'Asset details are required' };
    }

    const assetFields = ['productName', 'productImage', 'productType', 'productQuantity', 'availableQuantity', 'category', 'brand', 'model', 'department', 'location', 'description', 'specifications', 'serialNumber'];
    const asset = Object.fromEntries(Object.entries(body).filter(([key]) => assetFields.includes(key)));
    const textFields = ['productName', 'productImage', 'category', 'brand', 'model', 'department', 'location', 'description', 'serialNumber'];

    for (const key of textFields) {
        if (asset[key] !== undefined && typeof asset[key] !== 'string') {
            return { error: `${key} must be text` };
        }
        if (typeof asset[key] === 'string') asset[key] = asset[key].trim();
    }

    if (asset.productType !== undefined) {
        asset.productType = normalizeProductType(asset.productType);
        if (!asset.productType) return { error: 'Product type must be Returnable or Non-returnable' };
    }

    if (!partial && (typeof asset.productName !== 'string' || !asset.productName || !asset.productType)) {
        return { error: 'Product name and product type are required' };
    }

    for (const key of ['productQuantity', 'availableQuantity']) {
        if (asset[key] === undefined) continue;
        const rawQuantity = asset[key];
        if (!(typeof rawQuantity === 'number' && Number.isFinite(rawQuantity)) && !(typeof rawQuantity === 'string' && rawQuantity.trim())) {
            return { error: 'Asset quantities must be whole numbers' };
        }
        const quantity = Number(rawQuantity);
        const minimum = partial ? 0 : 1;
        if (!Number.isInteger(quantity) || quantity < minimum) {
            const label = key === 'availableQuantity' ? 'Available quantity' : 'Asset quantity';
            return { error: partial ? `${label} must be a non-negative whole number` : 'A positive whole-number quantity is required' };
        }
        asset[key] = quantity;
    }
    if (asset.productQuantity === undefined && !partial) {
        return { error: 'A positive whole-number quantity is required' };
    }

    if (asset.specifications !== undefined && (!asset.specifications || typeof asset.specifications !== 'object' || Array.isArray(asset.specifications))) {
        return { error: 'Specifications must be an object' };
    }
    if (asset.specifications) {
        const allowedSpecificationFields = ['warranty', 'maintenanceNotes', 'lastInspectionDate'];
        asset.specifications = pickTrimmedStrings(asset.specifications, allowedSpecificationFields);
    }

    return { asset };
}

function productTypeQuery(productType) {
    return { $regex: `^${productType}$`, $options: 'i' };
}

module.exports = {
    ADMIN_ROLE_FILTERS,
    ADMIN_REQUEST_STATUS_FILTERS,
    ASSET_STATUS_FILTERS,
    MANAGEABLE_USER_ROLES,
    PRODUCT_TYPES,
    USER_STATUS_FILTERS,
    normalizeProductType,
    pickTrimmedStrings,
    productTypeQuery,
    validateAssetInput,
};
