import { Store } from "./store";
import { modelRegistry } from "./misc";
import { StoreInternal } from "./store_internal";
import { ModelInternal } from "./model_internal";

import { proxy } from "@odoo/owl";

/** @returns {import("models").Store} */
export function makeStore(env, { localRegistry } = {}) {
    // fake store for now, until it becomes a model
    /** @type {import("models").Store} */
    const store = new Store();
    store.env = env;
    store.Model = Store;
    store._ = new StoreInternal();
    store.recordByLocalId = proxy(new Map());
    /** @type {Object<string, typeof import("./record").Record>} */
    const Models = {};
    const chosenModelRegistry = localRegistry ?? modelRegistry;
    for (const [, _OgClass] of chosenModelRegistry.getEntries()) {
        /** @type {typeof import("./record").Record} */
        const OgClass = _OgClass;
        if (store[OgClass.getName()]) {
            throw new Error(
                `There must be no duplicated Model Names (duplicate found: ${OgClass.getName()})`
            );
        }
        // The Model is a subclass of the model class: it carries the per-store
        // state (records, _, the store references) so the class itself, shared
        // through the registry (another store on the same page, the next
        // test), stays stateless; and it is what Record.new constructs, so the
        // Record constructor recognizes a record instantiation from
        // `new.target` (@see Record constructor).
        /** @type {typeof import("./record").Record} */
        const Model = { [OgClass.getName()]: class extends OgClass {} }[OgClass.getName()];
        Model._ = new ModelInternal();
        Object.assign(Model, {
            Class: OgClass,
            records: proxy({}),
            // the bootstrap store for now: it shares its internal state with
            // the real store record (@see Record constructor), and
            // makeTrueStore swaps in the real record once it exists
            store,
        });
        Model._.Model = Model;
        Models[Model.getName()] = Model;
        store[Model.getName()] = Model;
    }
    // before any field registers: registerField reaches the other models
    // through store.Models to cross-stamp inverses (@see
    // ModelInternal.registerField).
    store.Models = Models;
    // Make true store (as a model). One update cycle around the insert and the
    // reference swaps: computed fields stay on hold until the store record is
    // complete, so their first application sees it whole.
    return store.MAKE_UPDATE(function makeTrueStore() {
        const trueStore = store.Store.insert();
        for (const Model of Object.values(Models)) {
            Model.store = trueStore;
        }
        return trueStore;
    });
}
