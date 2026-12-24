// The public registry is the single source of category definitions.
// Its IDs are also folder names, so accept only safe, unique slugs.
export function validateCategories(value) {
    if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Invalid sound category registry.");
    const seen = new Set();
    return value.map(entry => {
        if (!entry || typeof entry.id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(entry.id) ||
            /^(upload|individual|con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(entry.id) || seen.has(entry.id) ||
            typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 80 ||
            !["steam","diesel","individual"].includes(entry.profile) || typeof entry.allowPacks !== "boolean" ||
            (entry.allowPacks && entry.profile === "individual"))
            throw new Error("Invalid or duplicate sound category definition.");
        seen.add(entry.id);
        return Object.freeze({id:entry.id,label:entry.label.trim(),profile:entry.profile,allowPacks:entry.allowPacks});
    });
}
let categories = Object.freeze([]);
export function setSoundCategories(value) {
    categories = Object.freeze(validateCategories(value));
    return categories;
}
export function getSoundCategories() { return categories; }
export function getSoundCategory(id) { return categories.find(c => c.id === id); }
export function allowsCollection(id, collection) {
    const category = getSoundCategory(id);
    return !!category && (collection === "individual" || (collection === "pack" && category.allowPacks));
}
export async function loadSoundCategories() {
    const url = new URL("../../sounds/categories.json", import.meta.url);
    const response = await fetch(url,{cache:"no-store"});
    if (!response.ok) throw new Error("Sound categories could not be loaded.");
    return setSoundCategories(await response.json());
}
