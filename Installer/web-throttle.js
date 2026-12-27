/* PMT Web Throttle classic-script entry point. */
(() => {
"use strict";

/* Local train management for the standalone PMT Web Throttle.
 * No hardware connections or network requests are made by this module.
 */
const TRAIN_STORAGE_KEY = "pmt.webThrottle.trains.v1";
const STORAGE_VERSION = 1;
const DEFAULT_TRAIN_PORT = 81;

function emptyTrainState() {
    return { version: STORAGE_VERSION, trains: [], selectedId: null };
}

function isIPv4Address(value) {
    if (typeof value !== "string") {
        return false;
    }
    const octets = value.split(".");
    return octets.length === 4 && octets.every((part) =>
        /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255
    );
}

function validateTrain(values) {
    const name = typeof values?.name === "string" ? values.name.trim() : "";
    const ip = typeof values?.ip === "string" ? values.ip.trim() : "";
    if (!name || name.length > 80) {
        return { error: "Enter a train name of 1 to 80 characters.", field: "name" };
    }
    if (!isIPv4Address(ip)) {
        return { error: "Enter a valid IPv4 address, such as 192.168.1.101.", field: "ip" };
    }
    const portText = typeof values?.port === "string" ? values.port.trim()
        : typeof values?.port === "number" ? String(values.port) : "";
    const port = Number(portText);
    if (!/^[0-9]{1,5}$/.test(portText) || port < 1 || port > 65535) {
        return { error: "Enter a port number from 1 to 65535.", field: "port" };
    }
    return { name, ip, port };
}

function parseTrainState(raw) {
    if (raw === null) {
        return emptyTrainState();
    }
    const invalid = () => new Error("Saved train data could not be read. It has not been overwritten.");
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        throw invalid();
    }
    if (!data || data.version !== STORAGE_VERSION || !Array.isArray(data.trains)) {
        throw invalid();
    }
    const ids = new Set();
    const trains = data.trains.map((train) => {
        // Earlier v1 records did not contain a port. Preserve their IDs and selection.
        const checked = validateTrain({
            ...train,
            port: train?.port === undefined ? DEFAULT_TRAIN_PORT : train.port
        });
        if (checked.error || typeof train?.id !== "string" || !train.id || ids.has(train.id)) {
            throw invalid();
        }
        ids.add(train.id);
        return { id: train.id, ...checked };
    });
    const selectedId = ids.has(data.selectedId) ? data.selectedId : (trains[0]?.id ?? null);
    return { version: STORAGE_VERSION, trains, selectedId };
}

function newTrainId() {
    if (typeof globalThis.crypto?.randomUUID === "function") {
        return globalThis.crypto.randomUUID();
    }
    // Local identity only; this is not an authentication or security token.
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function applyTrainAction(state, action, makeId = newTrainId) {
    const { trains, selectedId } = state;
    const result = (next, selected) => ({
        version: STORAGE_VERSION,
        trains: next,
        selectedId: next.some((train) => train.id === selected) ? selected : (next[0]?.id ?? null)
    });

    if (action.type === "add" || action.type === "edit") {
        const checked = validateTrain(action);
        if (checked.error) {
            throw Object.assign(new Error(checked.error), { field: checked.field });
        }
        if (action.type === "add") {
            const id = makeId();
            if (typeof id !== "string" || !id || trains.some((train) => train.id === id)) {
                throw new Error("A train identity could not be created. Please try again.");
            }
            return result([...trains, { id, ...checked }], selectedId ?? id);
        }
        if (!trains.some((train) => train.id === action.id)) {
            throw new Error("This train is no longer saved. Close the editor and try again.");
        }
        return result(trains.map((train) => train.id === action.id
            ? { id: train.id, ...checked }
            : train), selectedId);
    }

    if (action.type === "remove") {
        if (!trains.some((train) => train.id === action.id)) {
            throw new Error("This train is no longer saved.");
        }
        const remaining = trains.filter((train) => train.id !== action.id);
        return result(remaining, selectedId);
    }

    if (action.type === "select") {
        if (!trains.some((train) => train.id === action.id)) {
            throw new Error("This train is no longer saved.");
        }
        return result(trains, action.id);
    }

    throw new Error("Unknown train operation.");
}

function createTrainStore(storage, makeId = newTrainId) {
    const load = () => {
        let raw;
        try {
            raw = storage.getItem(TRAIN_STORAGE_KEY);
        } catch {
            throw new Error("Browser storage is unavailable. Allow local storage to manage trains.");
        }
        return parseTrainState(raw);
    };
    const commit = (action) => {
        // Reload first so changes made by another open Web Throttle page
        // are not silently discarded by a stale in-memory copy.
        const next = applyTrainAction(load(), action, makeId);
        try {
            storage.setItem(TRAIN_STORAGE_KEY, JSON.stringify(next));
        } catch {
            throw new Error("Your change could not be saved. Check that browser storage is available.");
        }
        return next;
    };
    return { load, commit };
}

function initialize() {
    const byId = (id) => document.getElementById(id);
    const openButton = byId("trainsOpen");
    const dialog = byId("trainsDialog");
    const select = byId("trainSelect");
    const list = byId("trainList");
    const addButton = byId("trainAdd");
    const form = byId("trainForm");
    const nameInput = byId("trainName");
    const ipInput = byId("trainIp");
    const portInput = byId("trainPort");
    const confirm = byId("removeConfirm");
    const mainStatus = byId("mainStatus");
    const dialogStatus = byId("dialogStatus");

    let state = emptyTrainState();
    let store;
    let editingId = null;
    let removingId = null;
    let connection;
    let selectionLocked = false;
    const getSelected = () => state.trains.find((train) => train.id === state.selectedId);

    const setStatus = (element, message = "", error = false) => {
        element.textContent = message;
        element.dataset.error = String(error);
    };

    function reportError(error) {
        const message = error?.message || "Unable to manage trains.";
        setStatus(dialog.open ? dialogStatus : mainStatus, message, true);
    }

    function render() {
        const selected = getSelected();
        select.replaceChildren();
        if (!state.trains.length) {
            const option = document.createElement("option");
            option.value = "";
            option.textContent = "No saved trains";
            select.append(option);
        } else {
            for (const train of state.trains) {
                const option = document.createElement("option");
                option.value = train.id;
                option.textContent = train.name + " — " + train.ip + ":" + train.port;
                select.append(option);
            }
        }
        select.disabled = selectionLocked || !state.trains.length;
        select.value = selected?.id ?? "";
        byId("selectedTrainAddress").textContent = selected
            ? "Selected address: " + selected.ip + ":" + selected.port
            : "Choose Trains to add your first locomotive.";

        byId("trainCount").textContent = String(state.trains.length);
        byId("trainEmpty").hidden = state.trains.length !== 0;
        list.replaceChildren();
        for (const train of state.trains) {
            const row = document.createElement("li");
            row.className = "train-list-row";

            const info = document.createElement("div");
            info.className = "train-row-info";
            const title = document.createElement("strong");
            title.textContent = train.name;
            const ip = document.createElement("span");
            ip.className = "train-row-ip";
            ip.textContent = train.ip + ":" + train.port;
            info.append(title, ip);

            const actions = document.createElement("div");
            actions.className = "train-row-actions";
            const edit = document.createElement("button");
            edit.type = "button";
            edit.className = "app-link";
            edit.textContent = "Edit";
            edit.setAttribute("aria-label", "Edit " + train.name);
            edit.addEventListener("click", () => showEditor(train.id));
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "app-link train-remove";
            remove.textContent = "Remove";
            remove.setAttribute("aria-label", "Remove " + train.name);
            remove.addEventListener("click", () => showRemoveConfirmation(train.id));
            actions.append(edit, remove);
            row.append(info, actions);
            list.append(row);
        }
        connection?.updateSelection();
    }

    function hideEditor() {
        editingId = null;
        form.hidden = true;
        form.reset();
        nameInput.removeAttribute("aria-invalid");
        ipInput.removeAttribute("aria-invalid");
        portInput.removeAttribute("aria-invalid");
    }

    function hideConfirmation() {
        removingId = null;
        confirm.hidden = true;
    }

    function showEditor(id = null) {
        const train = id === null ? null : state.trains.find((item) => item.id === id);
        if (id !== null && !train) {
            reportError(new Error("This train is no longer saved."));
            return;
        }
        hideConfirmation();
        hideEditor();
        editingId = id;
        byId("trainFormHeading").textContent = train ? "Edit Train" : "Add Train";
        nameInput.value = train?.name ?? "";
        ipInput.value = train?.ip ?? "";
        portInput.value = String(train?.port ?? DEFAULT_TRAIN_PORT);
        form.hidden = false;
        setStatus(dialogStatus);
        nameInput.focus();
        form.scrollIntoView({ block: "nearest" });
    }

    function showRemoveConfirmation(id) {
        const train = state.trains.find((item) => item.id === id);
        if (!train) {
            reportError(new Error("This train is no longer saved."));
            return;
        }
        hideEditor();
        removingId = id;
        byId("removeDescription").textContent =
            "Remove " + train.name + " (" + train.ip + ":" + train.port + ") from this browser’s saved trains?";
        confirm.hidden = false;
        setStatus(dialogStatus);
        byId("removeNo").focus();
        confirm.scrollIntoView({ block: "nearest" });
    }

    function commit(action) {
        if (selectionLocked) throw new Error("Disconnect the current train before changing saved trains.");
        if (!store) {
            throw new Error("Browser storage is unavailable. Your changes cannot be saved.");
        }
        const saved = store.commit(action);
        state = saved;
        render();
        return saved;
    }

    function refreshFromStorage() {
        if (selectionLocked) return;
        try {
            if (!store) {
                throw new Error("Browser storage is unavailable. Allow local storage to manage trains.");
            }
            state = store.load();
            render();
            setStatus(mainStatus);
            if (dialog.open) {
                setStatus(dialogStatus);
                if (editingId !== null && !state.trains.some((train) => train.id === editingId)) {
                    hideEditor();
                    setStatus(dialogStatus, "The train being edited was removed in another tab.", true);
                }
                if (removingId !== null && !state.trains.some((train) => train.id === removingId)) {
                    hideConfirmation();
                    setStatus(dialogStatus, "The train was already removed in another tab.");
                }
            }
        } catch (error) {
            reportError(error);
        }
    }

    try {
        store = createTrainStore(window.localStorage);
    } catch {
        // Some browser privacy or sandbox settings deny access to localStorage.
        // Keep the UI reviewable, but do not pretend changes can be persisted.
    }
    render();
    refreshFromStorage();
    openButton.addEventListener("click", () => {
        if (selectionLocked) return;
        hideEditor();
        hideConfirmation();
        setStatus(dialogStatus);
        dialog.showModal();
        refreshFromStorage();
        addButton.focus();
    });

    byId("trainsClose").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
        hideEditor();
        hideConfirmation();
        openButton.focus();
    });

    addButton.addEventListener("click", () => showEditor());
    byId("trainCancel").addEventListener("click", () => {
        hideEditor();
        setStatus(dialogStatus);
        addButton.focus();
    });

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        nameInput.removeAttribute("aria-invalid");
        ipInput.removeAttribute("aria-invalid");
        portInput.removeAttribute("aria-invalid");
        const checked = validateTrain({ name: nameInput.value, ip: ipInput.value, port: portInput.value });
        if (checked.error) {
            const input = { name: nameInput, ip: ipInput, port: portInput }[checked.field];
            input.setAttribute("aria-invalid", "true");
            setStatus(dialogStatus, checked.error, true);
            input.focus();
            return;
        }
        const editing = editingId !== null;
        try {
            commit({ type: editing ? "edit" : "add", id: editingId, ...checked });
            hideEditor();
            setStatus(dialogStatus, editing ? "Train updated." : "Train added.");
            setStatus(mainStatus);
            addButton.focus();
        } catch (error) {
            reportError(error);
        }
    });

    byId("removeNo").addEventListener("click", () => {
        hideConfirmation();
        setStatus(dialogStatus);
        addButton.focus();
    });

    byId("removeYes").addEventListener("click", () => {
        if (removingId === null) {
            return;
        }
        try {
            commit({ type: "remove", id: removingId });
            hideConfirmation();
            setStatus(dialogStatus, "Train removed.");
            setStatus(mainStatus);
            addButton.focus();
        } catch (error) {
            reportError(error);
        }
    });

    select.addEventListener("change", () => {
        try {
            commit({ type: "select", id: select.value });
            setStatus(mainStatus);
        } catch (error) {
            render();
            reportError(error);
        }
    });

    window.addEventListener("storage", (event) => {
        if (event.key === TRAIN_STORAGE_KEY || event.key === null) {
            refreshFromStorage();
        }
    });

    // Pin the selected endpoint while connecting or controlling a train.
    // Storage events from another tab are applied only after disconnect.
    connection = window.PmtWebThrottleConnection.attachThrottle({
        getSelected,
        lockSelection(locked) {
            selectionLocked = locked;
            openButton.disabled = locked;
            select.disabled = locked || !state.trains.length;
            if (!locked) refreshFromStorage();
        }
    });

    // Enable management only after all UI handlers have been registered.
    openButton.disabled = false;
}

if (typeof module !== "undefined" && module.exports) {
    // Allows the same state and persistence code to be regression tested in Node.
    module.exports = {
        TRAIN_STORAGE_KEY, emptyTrainState, isIPv4Address, validateTrain,
        parseTrainState, applyTrainAction, createTrainStore
    };
}

if (typeof document !== "undefined") {
    try {
        if (typeof document.getElementById("trainsDialog")?.showModal !== "function") {
            throw new Error("This browser does not support the train manager dialog.");
        }
        initialize();
    } catch (error) {
        console.error("Web Throttle initialization failed:", error);
        const button = document.getElementById("trainsOpen");
        const status = document.getElementById("mainStatus");
        if (button) {
            button.disabled = true;
        }
        if (status) {
            status.textContent = "The train manager could not start: " +
                (error?.message || "Unknown error.");
            status.dataset.error = "true";
        }
    }
}

})();
