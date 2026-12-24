import { marked } from "https://cdn.jsdelivr.net/npm/marked/lib/marked.esm.js";
import { mountSoundWorkbench } from "./audio/pmt-sound-workbench.js";
import { loadSoundCategories, getSoundCategories, getSoundCategory, allowsCollection } from "./audio/pmt-sound-categories.js";

const SOUND_UPLOAD_TIME_ZONE = "America/New_York";

function getEasternUploadTime(date) {
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: SOUND_UPLOAD_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        timeZoneName: "short"
    });
    const parts = Object.fromEntries(
        formatter
            .formatToParts(date)
            .filter((part) => part.type !== "literal")
            .map((part) => [part.type, part.value])
    );

    const easternAsUtc = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second)
    );
    const dateAtWholeSecond = Math.floor(date.getTime() / 1000) * 1000;
    const offsetMinutes = Math.round((easternAsUtc - dateAtWholeSecond) / 60000);
    const offsetSign = offsetMinutes >= 0 ? "+" : "-";
    const absoluteOffsetMinutes = Math.abs(offsetMinutes);
    const offsetHours = String(Math.floor(absoluteOffsetMinutes / 60)).padStart(2, "0");
    const offsetRemainderMinutes = String(absoluteOffsetMinutes % 60).padStart(2, "0");

    return {
        timestamp:
            parts.year +
            "-" +
            parts.month +
            "-" +
            parts.day +
            "T" +
            parts.hour +
            ":" +
            parts.minute +
            ":" +
            parts.second +
            offsetSign +
            offsetHours +
            ":" +
            offsetRemainderMinutes,
        abbreviation: parts.timeZoneName || "ET"
    };
}

function getDateTimeCacheBust() {
    return new Date().toISOString();
}

function getRandomCacheBust() {
    return Date.now() + "-" + Math.random();
}

function appendCacheBusterToAnchors() {
    const cacheBust = encodeURIComponent(getRandomCacheBust());
    const links = document.querySelectorAll("a[href]");

    for (const link of links) {
        const href = link.getAttribute("href");

        if (
            !href ||
            href.startsWith("#") ||
            href.startsWith("mailto:") ||
            href.startsWith("tel:") ||
            href.startsWith("javascript:")
        ) {
            continue;
        }

        try {
            const url = new URL(href, window.location.href);

            if (
                url.origin !== window.location.origin ||
                url.searchParams.has("v") ||
                url.searchParams.has("doc")
            ) {
                continue;
            }

            url.searchParams.set("v", cacheBust);
            link.setAttribute("href", url.toString());
        } catch {
            // Leave malformed or unsupported URLs unchanged.
        }
    }
}

const manifestUrls = new WeakMap();

async function loadFirmwareCatalog(catalogFile) {
    const versionsUrl = catalogFile + "?v=" + encodeURIComponent(getRandomCacheBust());
    const response = await fetch(versionsUrl, { cache: "no-store" });

    if (!response.ok) {
        throw new Error("HTTP " + response.status + " while loading " + versionsUrl);
    }

    const firmwareData = await response.json();

    if (
        !firmwareData ||
        firmwareData.schemaVersion !== 2 ||
        typeof firmwareData.boards !== "object" ||
        firmwareData.boards === null
    ) {
        throw new Error("Firmware versions JSON is missing the expected board catalog.");
    }

    for (const [boardKey, board] of Object.entries(firmwareData.boards)) {
        validateBoardConfiguration(boardKey, board);
    }

    return firmwareData;
}

async function loadFirmwareVersions() {
    return loadFirmwareCatalog("@firmware-versions.json");
}

async function loadHidFirmwareVersions() {
    return loadFirmwareCatalog("@hid-firmware-versions.json");
}

async function loadPmeFirmwareVersions() {
    return loadFirmwareCatalog("@pme-firmware-versions.json");
}

function validateBoardConfiguration(boardKey, board) {
    if (
        !board ||
        typeof board.label !== "string" ||
        typeof board.image !== "string" ||
        typeof board.chipFamily !== "string" ||
        typeof board.firmwareDirectory !== "string" ||
        !board.firmwareDirectory.includes("{version}") ||
        typeof board.latest !== "string" ||
        typeof board.dropdownDefault !== "string" ||
        !Array.isArray(board.parts) ||
        board.parts.length === 0 ||
        !Array.isArray(board.versions) ||
        board.versions.length === 0
    ) {
        throw new Error("Firmware board configuration is invalid for " + boardKey + ".");
    }

    const versions = new Set();

    for (const release of board.versions) {
        if (!release || typeof release.version !== "string" || !release.version.trim()) {
            throw new Error("Firmware release is invalid for " + boardKey + ".");
        }

        if (versions.has(release.version)) {
            throw new Error("Duplicate firmware version " + release.version + " for " + boardKey + ".");
        }

        versions.add(release.version);
    }

    if (!versions.has(board.latest)) {
        throw new Error("Latest firmware " + board.latest + " is not listed for " + boardKey + ".");
    }

    if (!versions.has(board.dropdownDefault)) {
        throw new Error(
            "Dropdown default firmware " + board.dropdownDefault + " is not listed for " + boardKey + "."
        );
    }

    for (const part of board.parts) {
        if (
            !part ||
            typeof part.file !== "string" ||
            !part.file.trim() ||
            !Number.isInteger(part.offset) ||
            part.offset < 0
        ) {
            throw new Error("Firmware flash part is invalid for " + boardKey + ".");
        }
    }
}

function getRelease(board, version) {
    return board.versions.find((release) => release.version === version) ?? null;
}

function getReleaseLabel(release) {
    return release.label || "v" + release.version;
}

function getFirmwareDirectoryUrl(board, version) {
    const encodedVersion = encodeURIComponent(version);
    const relativeDirectory = board.firmwareDirectory.replace("{version}", encodedVersion);
    return new URL(relativeDirectory, window.location.href);
}

function createManifestUrl(board, release, productName = "Poor Man's Throttle") {
    const firmwareDirectoryUrl = getFirmwareDirectoryUrl(board, release.version);
    const firmwareCacheBust = getRandomCacheBust();

    const manifest = {
        name: productName + " - " + board.label,
        version: release.version,
        new_install_prompt_erase: true,
        builds: [
            {
                chipFamily: board.chipFamily,
                parts: board.parts.map((part) => {
                    const firmwareUrl = new URL(part.file, firmwareDirectoryUrl);
                    firmwareUrl.searchParams.set("v", firmwareCacheBust);

                    return {
                        path: firmwareUrl.href,
                        offset: part.offset
                    };
                })
            }
        ]
    };

    const blob = new Blob([JSON.stringify(manifest)], { type: "application/json" });
    return URL.createObjectURL(blob);
}

function setInstallButtonManifest(button, board, release, productName = "Poor Man's Throttle") {
    const previousUrl = manifestUrls.get(button);
    if (previousUrl) {
        URL.revokeObjectURL(previousUrl);
    }

    const manifestUrl = createManifestUrl(board, release, productName);
    manifestUrls.set(button, manifestUrl);
    button.setAttribute("manifest", manifestUrl);
}

function clearInstallButtonManifest(button) {
    if (!button) {
        return;
    }

    const previousUrl = manifestUrls.get(button);
    if (previousUrl) {
        URL.revokeObjectURL(previousUrl);
        manifestUrls.delete(button);
    }

    button.setAttribute("manifest", "");
}

function populateFirmwareSelect(select, board) {
    select.innerHTML = "";

    for (const release of board.versions) {
        const option = document.createElement("option");
        option.value = release.version;
        option.textContent = getReleaseLabel(release);
        select.appendChild(option);
    }

    select.value = board.dropdownDefault;

    if (!select.value && select.options.length > 0) {
        select.selectedIndex = 0;
    }
}

function setBoardChoiceState(selectedBoardChoice) {
    const choices = document.querySelectorAll(".board-choice[data-board-choice]");
    const s3OtaCard = document.getElementById("s3OtaCard");

    for (const choice of choices) {
        const isSelected = choice.dataset.boardChoice === selectedBoardChoice;
        choice.setAttribute("aria-pressed", String(isSelected));
        choice.classList.toggle("is-selected", isSelected);

        const action = choice.querySelector(".board-choice-action");
        if (action) {
            if (isSelected) {
                action.textContent = "Selected";
            } else {
                action.textContent =
                    choice.dataset.boardChoice === "s3"
                        ? "I have an S3 board"
                        : "I have this board";
            }
        }
    }

    if (s3OtaCard) {
        s3OtaCard.hidden = selectedBoardChoice !== "s3";
    }
}

function setS3VariantChoiceState(selectedBoardKey) {
    const choices = document.querySelectorAll(".s3-variant-choice[data-board]");

    for (const choice of choices) {
        const boardKey = choice.dataset.board;
        const isSelected = boardKey === selectedBoardKey;
        choice.setAttribute("aria-pressed", String(isSelected));
        choice.classList.toggle("is-selected", isSelected);

        const action = choice.querySelector(".s3-variant-action");
        if (action) {
            const variantName = boardKey === "s3-n8r8" ? "N8R8" : "N16R8";
            action.textContent = isSelected ? "Selected" : "I have " + variantName;
        }
    }
}

function isLocalPreviewEnvironment() {
    const protocol = window.location.protocol.toLowerCase();
    return protocol !== "http:" && protocol !== "https:";
}

function showFirmwareLoadError() {
    const errorCard = document.getElementById("firmwareLoadError");
    const panel = document.getElementById("boardInstallPanel");
    const s3VariantPanel = document.getElementById("s3VariantPanel");

    if (errorCard) {
        const isPreview = isLocalPreviewEnvironment();
        const kicker = errorCard.querySelector(".card-kicker");
        const heading = errorCard.querySelector("h3");
        const message = errorCard.querySelector(".note");

        errorCard.classList.toggle("firmware-preview-card", isPreview);
        errorCard.setAttribute("role", isPreview ? "status" : "alert");

        if (isPreview) {
            if (kicker) {
                kicker.textContent = "Preview mode";
            }

            if (heading) {
                heading.textContent = "Firmware controls load on the hosted website.";
            }

            if (message) {
                message.textContent =
                    "This editor preview can still be used to check the page layout. " +
                    "Use the hosted HTTPS website in Chrome or Edge to install firmware.";
            }
        } else {
            if (kicker) {
                kicker.textContent = "Installer problem";
            }

            if (heading) {
                heading.textContent = "Firmware information could not be loaded.";
            }

            if (message) {
                message.textContent =
                    "Refresh this page and try again. If the message returns, please contact " +
                    "Poor Man's Throttle support before flashing.";
            }
        }

        errorCard.hidden = false;
    }

    if (panel) {
        panel.hidden = true;
    }

    if (s3VariantPanel) {
        s3VariantPanel.hidden = true;
    }
}

async function updateFirmwareInstaller() {
    const boardChoices = document.querySelectorAll(".board-choice[data-board-choice]");
    const s3VariantChoices = document.querySelectorAll(".s3-variant-choice[data-board]");
    const s3VariantPanel = document.getElementById("s3VariantPanel");
    const panel = document.getElementById("boardInstallPanel");
    const selectedBoardName = document.getElementById("selectedBoardName");
    const selectedBoardImage = document.getElementById("selectedBoardImage");
    const sel = document.getElementById("fwSel");
    const olderBtn = document.getElementById("olderBtn");
    const latestBtn = document.getElementById("latestBtn");
    const latestVersionLabel = document.getElementById("latestVersionLabel");
    const dropdownDefaultNote = document.getElementById("dropdownDefaultNote");
    const androidGuideLink = document.getElementById("androidGuideLink");
    const androidApkLink = document.getElementById("androidApkLink");

    if (
        boardChoices.length > 0 &&
        s3VariantChoices.length > 0 &&
        s3VariantPanel &&
        panel &&
        selectedBoardName &&
        selectedBoardImage &&
        sel &&
        olderBtn &&
        latestBtn &&
        latestVersionLabel
    ) {
        try {
            const firmwareData = await loadFirmwareVersions();

            const resetInstallSelection = () => {
                panel.hidden = true;
                sel.onchange = null;
                clearInstallButtonManifest(olderBtn);
                clearInstallButtonManifest(latestBtn);
            };

            const selectBoard = (boardKey) => {
                const board = firmwareData.boards[boardKey];

                if (!board) {
                    console.error("Unknown firmware board: " + boardKey);
                    showFirmwareLoadError();
                    resetInstallSelection();
                    return;
                }

                const latestRelease = getRelease(board, board.latest);
                const dropdownRelease = getRelease(board, board.dropdownDefault);

                if (!latestRelease || !dropdownRelease) {
                    console.error("Firmware version configuration is incomplete for " + boardKey + ".");
                    showFirmwareLoadError();
                    resetInstallSelection();
                    return;
                }

                const isS3 = boardKey === "s3" || boardKey === "s3-n8r8";
                setBoardChoiceState(isS3 ? "s3" : "classic");
                setS3VariantChoiceState(isS3 ? boardKey : null);
                s3VariantPanel.hidden = !isS3;

                selectedBoardName.textContent = board.label;
                selectedBoardImage.src = board.image;
                selectedBoardImage.alt = board.label + " board";
                selectedBoardImage.dataset.board = boardKey;

                latestVersionLabel.textContent = "Version " + board.latest;
                populateFirmwareSelect(sel, board);

                setInstallButtonManifest(latestBtn, board, latestRelease);

                const updateSelectedManifest = () => {
                    const selectedRelease = getRelease(board, sel.value);
                    if (!selectedRelease) {
                        clearInstallButtonManifest(olderBtn);
                        return;
                    }

                    setInstallButtonManifest(olderBtn, board, selectedRelease);
                };

                sel.onchange = updateSelectedManifest;
                updateSelectedManifest();

                if (dropdownDefaultNote) {
                    dropdownDefaultNote.textContent = 
                        //"This list opens on " + getReleaseLabel(dropdownRelease) + ". " +
                        "You can choose any version shown to install.";
                }

                panel.hidden = false;
            };

            for (const choice of boardChoices) {
                choice.addEventListener("click", () => {
                    const selectedChoice = choice.dataset.boardChoice;

                    if (selectedChoice === "classic") {
                        setBoardChoiceState("classic");
                        setS3VariantChoiceState(null);
                        s3VariantPanel.hidden = true;
                        selectBoard("classic");
                        return;
                    }

                    if (selectedChoice === "s3") {
                        setBoardChoiceState("s3");
                        setS3VariantChoiceState(null);
                        s3VariantPanel.hidden = false;

                        // Never keep an old S3 manifest attached while the user is
                        // deciding between N16R8 and N8R8.
                        resetInstallSelection();
                    }
                });
            }

            for (const choice of s3VariantChoices) {
                choice.addEventListener("click", () => {
                    selectBoard(choice.dataset.board);
                });
            }
        } catch (error) {
            console.error(error);
            showFirmwareLoadError();
            clearInstallButtonManifest(olderBtn);
            clearInstallButtonManifest(latestBtn);
        }
    }

    if (androidGuideLink) {
        androidGuideLink.setAttribute(
            "href",
            "android-guide.html?v=" + encodeURIComponent(getRandomCacheBust())
        );
    }

    if (androidApkLink) {
        androidApkLink.setAttribute(
            "href",
            "downloads/poor-mans-throttle-latest.apk?v=" + encodeURIComponent(getRandomCacheBust())
        );

        try {
            const androidVersion = await loadAndroidVersion();
            androidApkLink.textContent = "Download Android version " + androidVersion;
        } catch (error) {
            console.error(error);
            androidApkLink.textContent = "Download latest Android version";
        }
    }
}


function setHidBoardChoiceState(selectedBoardChoice) {
    const section = document.getElementById("hidFirmwareInstallation");
    if (!section) {
        return;
    }

    const choices = section.querySelectorAll(".hid-board-choice[data-hid-board-choice]");

    for (const choice of choices) {
        const isSelected = choice.dataset.hidBoardChoice === selectedBoardChoice;
        choice.setAttribute("aria-pressed", String(isSelected));
        choice.classList.toggle("is-selected", isSelected);

        const action = choice.querySelector(".board-choice-action");
        if (action) {
            if (isSelected) {
                action.textContent = "Selected";
            } else {
                action.textContent =
                    choice.dataset.hidBoardChoice === "s3"
                        ? "I have an S3 board"
                        : "I have this board";
            }
        }
    }
}

function setHidS3VariantChoiceState(selectedBoardKey) {
    const section = document.getElementById("hidFirmwareInstallation");
    if (!section) {
        return;
    }

    const choices = section.querySelectorAll(".hid-s3-variant-choice[data-hid-board]");

    for (const choice of choices) {
        const boardKey = choice.dataset.hidBoard;
        const isSelected = boardKey === selectedBoardKey;
        choice.setAttribute("aria-pressed", String(isSelected));
        choice.classList.toggle("is-selected", isSelected);

        const action = choice.querySelector(".s3-variant-action");
        if (action) {
            const variantName = boardKey === "s3-n8r8" ? "N8R8" : "N16R8";
            action.textContent = isSelected ? "Selected" : "I have " + variantName;
        }
    }
}

function showHidFirmwareLoadError() {
    const errorCard = document.getElementById("hidFirmwareLoadError");
    const panel = document.getElementById("hidBoardInstallPanel");
    const s3VariantPanel = document.getElementById("hidS3VariantPanel");

    if (errorCard) {
        const isPreview = isLocalPreviewEnvironment();
        const kicker = errorCard.querySelector(".card-kicker");
        const heading = errorCard.querySelector("h3");
        const message = errorCard.querySelector(".note");

        errorCard.classList.toggle("firmware-preview-card", isPreview);
        errorCard.setAttribute("role", isPreview ? "status" : "alert");

        if (isPreview) {
            if (kicker) {
                kicker.textContent = "Preview mode";
            }

            if (heading) {
                heading.textContent = "HID firmware controls load on the hosted website.";
            }

            if (message) {
                message.textContent =
                    "This editor preview can still be used to check the page layout. " +
                    "Use the hosted HTTPS website in Chrome or Edge to install Poor Man's HID firmware.";
            }
        } else {
            if (kicker) {
                kicker.textContent = "Installer problem";
            }

            if (heading) {
                heading.textContent = "Poor Man's HID firmware information could not be loaded.";
            }

            if (message) {
                message.textContent =
                    "Refresh this page and try again. If the message returns, please contact " +
                    "Poor Man's Throttle support before flashing.";
            }
        }

        errorCard.hidden = false;
    }

    if (panel) {
        panel.hidden = true;
    }

    if (s3VariantPanel) {
        s3VariantPanel.hidden = true;
    }
}

async function updateHidFirmwareInstaller() {
    const section = document.getElementById("hidFirmwareInstallation");
    if (!section) {
        return;
    }

    const boardChoices = section.querySelectorAll(".hid-board-choice[data-hid-board-choice]");
    const s3VariantChoices = section.querySelectorAll(".hid-s3-variant-choice[data-hid-board]");
    const s3VariantPanel = document.getElementById("hidS3VariantPanel");
    const panel = document.getElementById("hidBoardInstallPanel");
    const selectedBoardName = document.getElementById("hidSelectedBoardName");
    const selectedBoardImage = document.getElementById("hidSelectedBoardImage");
    const sel = document.getElementById("hidFwSel");
    const olderBtn = document.getElementById("hidOlderBtn");
    const latestBtn = document.getElementById("hidLatestBtn");
    const latestVersionLabel = document.getElementById("hidLatestVersionLabel");
    const dropdownDefaultNote = document.getElementById("hidDropdownDefaultNote");

    if (
        boardChoices.length === 0 ||
        s3VariantChoices.length === 0 ||
        !s3VariantPanel ||
        !panel ||
        !selectedBoardName ||
        !selectedBoardImage ||
        !sel ||
        !olderBtn ||
        !latestBtn ||
        !latestVersionLabel
    ) {
        return;
    }

    try {
        const firmwareData = await loadHidFirmwareVersions();

        const resetInstallSelection = () => {
            panel.hidden = true;
            sel.onchange = null;
            clearInstallButtonManifest(olderBtn);
            clearInstallButtonManifest(latestBtn);
        };

        const selectBoard = (boardKey) => {
            const board = firmwareData.boards[boardKey];

            if (!board) {
                console.error("Unknown Poor Man's HID firmware board: " + boardKey);
                showHidFirmwareLoadError();
                resetInstallSelection();
                return;
            }

            const latestRelease = getRelease(board, board.latest);
            const dropdownRelease = getRelease(board, board.dropdownDefault);

            if (!latestRelease || !dropdownRelease) {
                console.error("Poor Man's HID firmware version configuration is incomplete for " + boardKey + ".");
                showHidFirmwareLoadError();
                resetInstallSelection();
                return;
            }

            const isS3 = boardKey === "s3-n16r8" || boardKey === "s3-n8r8";
            setHidBoardChoiceState(isS3 ? "s3" : "classic");
            setHidS3VariantChoiceState(isS3 ? boardKey : null);
            s3VariantPanel.hidden = !isS3;

            selectedBoardName.textContent = board.label;
            selectedBoardImage.src = board.image;
            selectedBoardImage.alt = board.label + " board";
            selectedBoardImage.dataset.board = boardKey;

            latestVersionLabel.textContent = "Version " + board.latest;
            populateFirmwareSelect(sel, board);

            setInstallButtonManifest(latestBtn, board, latestRelease, "Poor Man's HID");

            const updateSelectedManifest = () => {
                const selectedRelease = getRelease(board, sel.value);
                if (!selectedRelease) {
                    clearInstallButtonManifest(olderBtn);
                    return;
                }

                setInstallButtonManifest(olderBtn, board, selectedRelease, "Poor Man's HID");
            };

            sel.onchange = updateSelectedManifest;
            updateSelectedManifest();

            if (dropdownDefaultNote) {
                dropdownDefaultNote.textContent = "You can choose any Poor Man's HID version shown to install.";
            }

            panel.hidden = false;
        };

        for (const choice of boardChoices) {
            choice.addEventListener("click", () => {
                const selectedChoice = choice.dataset.hidBoardChoice;

                if (selectedChoice === "classic") {
                    setHidBoardChoiceState("classic");
                    setHidS3VariantChoiceState(null);
                    s3VariantPanel.hidden = true;
                    selectBoard("classic");
                    return;
                }

                if (selectedChoice === "s3") {
                    setHidBoardChoiceState("s3");
                    setHidS3VariantChoiceState(null);
                    s3VariantPanel.hidden = false;

                    // Never keep an old S3 manifest attached while the user is
                    // deciding between N16R8 and N8R8.
                    resetInstallSelection();
                }
            });
        }

        for (const choice of s3VariantChoices) {
            choice.addEventListener("click", () => {
                selectBoard(choice.dataset.hidBoard);
            });
        }
    } catch (error) {
        console.error(error);
        showHidFirmwareLoadError();
        clearInstallButtonManifest(olderBtn);
        clearInstallButtonManifest(latestBtn);
    }
}

async function updatePmeFirmwareInstaller() {
    const section = document.getElementById("pmeFirmwareInstallation");
    if (!section) {
        return;
    }

    const panel = document.getElementById("pmeBoardInstallPanel");
    const errorCard = document.getElementById("pmeFirmwareLoadError");
    const noFirmware = document.getElementById("pmeNoFirmware");
    const sel = document.getElementById("pmeFwSel");
    const olderBtn = document.getElementById("pmeOlderBtn");
    const latestBtn = document.getElementById("pmeLatestBtn");

    if (!panel || !errorCard || !noFirmware || !sel || !olderBtn || !latestBtn) {
        return;
    }

    panel.hidden = true;
    errorCard.hidden = true;
    noFirmware.hidden = true;
    sel.onchange = null;
    clearInstallButtonManifest(olderBtn);
    clearInstallButtonManifest(latestBtn);

    try {
        const firmwareData = await loadPmeFirmwareVersions();
        const keys = Object.keys(firmwareData.boards);
        if (keys.length === 0) {
            noFirmware.hidden = false;
            return;
        }
        if (keys.length !== 1 || keys[0] !== "s3-n16r8") {
            throw new Error("Unknown PME public firmware board.");
        }

        const board = firmwareData.boards["s3-n16r8"];
        const expectedParts = new Map([
            ["PoorMansExtender.ino.bootloader.bin", 0],
            ["PoorMansExtender.ino.partitions.bin", 32768],
            ["boot_app0.bin", 57344],
            ["PoorMansExtender.ino.bin", 65536]
        ]);
        if (board.chipFamily !== "ESP32-S3" ||
            board.firmwareDirectory !== "../firmware/pme/s3-n16r8/{version}/" ||
            board.parts.length !== expectedParts.size ||
            new Set(board.parts.map(part => part.file)).size !== expectedParts.size ||
            board.parts.some(part => expectedParts.get(part.file) !== part.offset) ||
            board.versions.some(release => !/^\d+\.\d+\.\d+$/.test(release.version))) {
            throw new Error("Invalid PME firmware board configuration.");
        }
        const latestRelease = getRelease(board, board.latest);
        document.getElementById("pmeSelectedBoardName").textContent = board.label;
        const boardImage = document.getElementById("pmeSelectedBoardImage");
        boardImage.src = board.image;
        boardImage.alt = board.label + " board";
        boardImage.dataset.board = "s3-n16r8";
        document.getElementById("pmeLatestVersionLabel").textContent = "Version " + board.latest;
        populateFirmwareSelect(sel, board);
        setInstallButtonManifest(latestBtn, board, latestRelease, "Poor Man's Extender");

        sel.onchange = () => {
            const release = getRelease(board, sel.value);
            if (release) {
                setInstallButtonManifest(olderBtn, board, release, "Poor Man's Extender");
            } else {
                clearInstallButtonManifest(olderBtn);
            }
        };
        sel.onchange();
        document.getElementById("pmeDropdownDefaultNote").textContent =
            "You can choose any Poor Man's Extender version shown to install.";
        panel.hidden = false;
    } catch (error) {
        console.error(error);
        sel.onchange = null;
        clearInstallButtonManifest(olderBtn);
        clearInstallButtonManifest(latestBtn);
        panel.hidden = true;
        errorCard.hidden = false;
    }
}


async function loadAndroidVersion() {
    const versionUrl = "downloads/version.txt?v=" + encodeURIComponent(getRandomCacheBust());
    const response = await fetch(versionUrl, { cache: "no-store" });

    if (!response.ok) {
        throw new Error("HTTP " + response.status + " while loading " + versionUrl);
    }

    const version = (await response.text()).trim();

    if (!version) {
        throw new Error("Android version text file is empty.");
    }

    return version;
}

async function loadAndroidGuide() {
    const target = document.getElementById("guideContent");
    if (!target) {
        return;
    }

    const pathBase = window.location.pathname.includes("/PoorMansThrottle-DIY/")
        ? "/PoorMansThrottle-DIY"
        : "";

    const markdownCacheBust = encodeURIComponent(getRandomCacheBust());
    const guideUrl =
        pathBase + "/docs/10_mobile_device_installation_instructions.md?v=" + markdownCacheBust;

    try {
        const response = await fetch(guideUrl, { cache: "no-store" });

        if (!response.ok) {
            throw new Error("HTTP " + response.status + " while loading " + guideUrl);
        }

        const markdown = await response.text();

        if (!markdown.trim()) {
            target.innerHTML =
                "<p class=\"note warn\">The Markdown file loaded, but it appears to be empty.</p>";
            return;
        }

        target.innerHTML = marked.parse(markdown);
    } catch (error) {
        target.innerHTML =
            "<p class=\"note warn\">Unable to load the Android installation instructions.</p>" +
            "<p class=\"note\">Details: " + String(error.message) + "</p>";
        console.error(error);
    }
}


function initializeChangelog() {
    const changelogDialog = document.getElementById("changelogDialog");
    const closeChangelogButton = document.getElementById("closeChangelogButton");
    const changelogStatus = document.getElementById("changelogStatus");
    const changelogContent = document.getElementById("changelogContent");
    const changelogTabs = Array.from(document.querySelectorAll(".changelog-tab"));
    const changelogOpenButtons = Array.from(document.querySelectorAll("[data-open-changelog]"));

    if (
        !changelogDialog ||
        !closeChangelogButton ||
        !changelogStatus ||
        !changelogContent ||
        changelogTabs.length === 0 ||
        changelogOpenButtons.length === 0
    ) {
        return;
    }

    const changelogSources = {
        app: {
            label: "App",
            fileName: "CHANGELOG_App.md",
            path: "../CHANGELOG_App.md"
        },
        firmware: {
            label: "Firmware",
            fileName: "CHANGELOG_Firmware.md",
            path: "../CHANGELOG_Firmware.md"
        }
    };

    let activeChangelog = "app";

    function addChangelogCacheBuster(url) {
        const cacheBustedUrl = new URL(url, window.location.href);
        cacheBustedUrl.searchParams.set("v", getRandomCacheBust());
        return cacheBustedUrl.href;
    }

    function escapeHtml(value) {
        return String(value)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll("\"", "&quot;")
            .replaceAll("'", "&#39;");
    }

    function sanitizeMarkdownHref(rawHref) {
        const href = String(rawHref || "").trim();
        if (!href) {
            return null;
        }

        try {
            const url = new URL(href, window.location.href);
            if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
                return url.href;
            }

            if (
                url.origin === window.location.origin &&
                (url.protocol === "file:" || url.protocol === window.location.protocol)
            ) {
                return url.href;
            }
        } catch {
            return null;
        }

        return null;
    }

    function renderInlineMarkdown(value) {
        const protectedTokens = [];
        let text = String(value ?? "");

        const protect = (html) => {
            const token = "PMTMDTOKEN" + protectedTokens.length + "END";
            protectedTokens.push(html);
            return token;
        };

        text = text.replace(/`([^`\n]+)`/g, (_, code) =>
            protect("<code>" + escapeHtml(code) + "</code>")
        );

        text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
            const safeHref = sanitizeMarkdownHref(href);
            if (!safeHref) {
                return label;
            }

            return protect(
                "<a href=\"" +
                escapeHtml(safeHref) +
                "\" target=\"_blank\" rel=\"noopener noreferrer\">" +
                escapeHtml(label) +
                "</a>"
            );
        });

        text = escapeHtml(text);
        text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        text = text.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
        text = text.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
        text = text.replace(/_([^_\n]+)_/g, "<em>$1</em>");

        protectedTokens.forEach((html, index) => {
            text = text.replace("PMTMDTOKEN" + index + "END", html);
        });

        return text;
    }

    function splitMarkdownTableRow(line) {
        let row = String(line || "").trim();
        if (row.startsWith("|")) {
            row = row.slice(1);
        }
        if (row.endsWith("|")) {
            row = row.slice(0, -1);
        }

        return row.split("|").map((cell) => cell.trim());
    }

    function isMarkdownTableDivider(line) {
        const cells = splitMarkdownTableRow(line);
        return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
    }

    function renderMarkdown(markdown) {
        const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
        const output = [];
        let index = 0;

        const isBlockStart = (line, nextLine) => {
            const trimmed = String(line || "").trim();
            return (
                trimmed === "" ||
                /^#{1,6}\s+/.test(trimmed) ||
                /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed) ||
                /^```/.test(trimmed) ||
                /^\s*>\s?/.test(line) ||
                /^\s*[-*+]\s+/.test(line) ||
                /^\s*\d+\.\s+/.test(line) ||
                (trimmed.includes("|") && isMarkdownTableDivider(nextLine || ""))
            );
        };

        while (index < lines.length) {
            const rawLine = lines[index];
            const trimmed = rawLine.trim();

            if (!trimmed) {
                index += 1;
                continue;
            }

            const fenceMatch = trimmed.match(/^```(.*)$/);
            if (fenceMatch) {
                const language = fenceMatch[1].trim();
                const codeLines = [];
                index += 1;
                while (index < lines.length && !lines[index].trim().startsWith("```")) {
                    codeLines.push(lines[index]);
                    index += 1;
                }
                if (index < lines.length) {
                    index += 1;
                }
                const languageClass = language
                    ? " class=\"language-" + escapeHtml(language) + "\""
                    : "";
                output.push(
                    "<pre><code" +
                    languageClass +
                    ">" +
                    escapeHtml(codeLines.join("\n")) +
                    "</code></pre>"
                );
                continue;
            }

            const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
            if (headingMatch) {
                const level = headingMatch[1].length;
                output.push(
                    "<h" +
                    level +
                    ">" +
                    renderInlineMarkdown(headingMatch[2]) +
                    "</h" +
                    level +
                    ">"
                );
                index += 1;
                continue;
            }

            if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
                output.push("<hr>");
                index += 1;
                continue;
            }

            if (
                trimmed.includes("|") &&
                index + 1 < lines.length &&
                isMarkdownTableDivider(lines[index + 1])
            ) {
                const headers = splitMarkdownTableRow(rawLine);
                const rows = [];
                index += 2;

                while (
                    index < lines.length &&
                    lines[index].trim().includes("|") &&
                    lines[index].trim() !== ""
                ) {
                    rows.push(splitMarkdownTableRow(lines[index]));
                    index += 1;
                }

                const headHtml = headers
                    .map((cell) => "<th>" + renderInlineMarkdown(cell) + "</th>")
                    .join("");
                const bodyHtml = rows
                    .map((row) => {
                        const cells = headers
                            .map(
                                (_, cellIndex) =>
                                    "<td>" +
                                    renderInlineMarkdown(row[cellIndex] ?? "") +
                                    "</td>"
                            )
                            .join("");
                        return "<tr>" + cells + "</tr>";
                    })
                    .join("");

                output.push(
                    "<div class=\"markdown-table-wrap\"><table><thead><tr>" +
                    headHtml +
                    "</tr></thead><tbody>" +
                    bodyHtml +
                    "</tbody></table></div>"
                );
                continue;
            }

            if (/^\s*>\s?/.test(rawLine)) {
                const quoteLines = [];
                while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
                    quoteLines.push(lines[index].replace(/^\s*>\s?/, "").trim());
                    index += 1;
                }
                output.push(
                    "<blockquote>" +
                    renderInlineMarkdown(quoteLines.join(" ")) +
                    "</blockquote>"
                );
                continue;
            }

            const unorderedMatch = rawLine.match(/^\s*[-*+]\s+(.+)$/);
            const orderedMatch = rawLine.match(/^\s*\d+\.\s+(.+)$/);
            if (unorderedMatch || orderedMatch) {
                const ordered = Boolean(orderedMatch);
                const listTag = ordered ? "ol" : "ul";
                const itemPattern = ordered ? /^\s*\d+\.\s+(.+)$/ : /^\s*[-*+]\s+(.+)$/;
                const items = [];

                while (index < lines.length) {
                    const itemMatch = lines[index].match(itemPattern);
                    if (!itemMatch) {
                        break;
                    }
                    items.push("<li>" + renderInlineMarkdown(itemMatch[1]) + "</li>");
                    index += 1;
                }

                output.push("<" + listTag + ">" + items.join("") + "</" + listTag + ">");
                continue;
            }

            const paragraphLines = [trimmed];
            index += 1;

            while (
                index < lines.length &&
                !isBlockStart(lines[index], lines[index + 1]) &&
                lines[index].trim() !== ""
            ) {
                paragraphLines.push(lines[index].trim());
                index += 1;
            }

            output.push("<p>" + renderInlineMarkdown(paragraphLines.join(" ")) + "</p>");
        }

        return "<div class=\"markdown-body\">" + output.join("") + "</div>";
    }

    function selectChangelogTab(kind) {
        activeChangelog = kind;
        changelogTabs.forEach((tab) => {
            tab.setAttribute(
                "aria-selected",
                tab.dataset.changelog === kind ? "true" : "false"
            );
        });
    }

    async function loadChangelog(kind) {
        const source = changelogSources[kind];
        if (!source) {
            return;
        }

        selectChangelogTab(kind);
        changelogStatus.textContent = "Loading " + source.label + " changelog…";
        changelogContent.setAttribute("aria-busy", "true");
        changelogContent.innerHTML = "";

        try {
            const response = await fetch(addChangelogCacheBuster(source.path), {
                cache: "no-store"
            });
            if (!response.ok) {
                throw new Error("HTTP " + response.status);
            }

            const markdown = await response.text();
            changelogContent.innerHTML = renderMarkdown(markdown);
            changelogStatus.textContent = source.label + " changelog loaded.";
            changelogContent.scrollTop = 0;
        } catch (error) {
            console.error("Failed to load " + source.fileName, error);
            changelogStatus.textContent = "";
            changelogContent.innerHTML =
                "<div class=\"changelog-error\">The " +
                escapeHtml(source.label) +
                " changelog could not be loaded. Please try again later.</div>";
        } finally {
            changelogContent.setAttribute("aria-busy", "false");
        }
    }

    changelogOpenButtons.forEach((button) => {
        button.addEventListener("click", () => {
            const kind = button.dataset.openChangelog;
            if (!kind || !changelogSources[kind]) {
                return;
            }

            selectChangelogTab(kind);
            if (!changelogDialog.open) {
                changelogDialog.showModal();
            }
            void loadChangelog(kind);
        });
    });

    closeChangelogButton.addEventListener("click", () => {
        changelogDialog.close();
    });

    changelogTabs.forEach((tab) => {
        tab.addEventListener("click", () => {
            const kind = tab.dataset.changelog;
            if (kind && changelogSources[kind] && kind !== activeChangelog) {
                void loadChangelog(kind);
            }
        });
    });
}

const SOUND_PACK_GITHUB_OWNER = "jamocle";
const SOUND_PACK_GITHUB_REPOSITORY = "PoorMansThrottle-DIY";
const SOUND_PACK_GITHUB_BRANCH = "main";
const SOUND_PACK_REPOSITORY_DIRECTORY = "sounds";
let soundPacksLoadPromise = null;

function getSoundPackDisplayName(fileName) {
    return fileName
        .replace(/\.zip$/i, "")
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function buildGitHubContentsApiUrl(category, collection) {
    const pathSegments = [
        SOUND_PACK_REPOSITORY_DIRECTORY,
        category
    ];

    if (collection === "individual") {
        pathSegments.push("individual");
    }

    const path = pathSegments.map((segment) => encodeURIComponent(segment)).join("/");
    return (
        "https://api.github.com/repos/" +
        encodeURIComponent(SOUND_PACK_GITHUB_OWNER) +
        "/" +
        encodeURIComponent(SOUND_PACK_GITHUB_REPOSITORY) +
        "/contents/" +
        path +
        "?ref=" +
        encodeURIComponent(SOUND_PACK_GITHUB_BRANCH)
    );
}

function getSoundCollectionLabel(collection) {
    return collection === "individual" ? "individual sounds" : "sound packs";
}

async function loadSoundPackCategory(category, collection) {
    const apiUrl = buildGitHubContentsApiUrl(category, collection);
    const response = await fetch(apiUrl, { cache: "no-store" });
    const collectionLabel = getSoundCollectionLabel(collection);

    if (response.status === 404) {
        return [];
    }

    if (!response.ok) {
        const error = new Error(
            "HTTP " + response.status + " while loading " + category + " " + collectionLabel + "."
        );
        error.status = response.status;
        throw error;
    }

    const entries = await response.json();

    if (!Array.isArray(entries)) {
        throw new Error("Unexpected GitHub response while loading " + category + " " + collectionLabel + ".");
    }

    return entries
        .filter((entry) =>
            entry &&
            entry.type === "file" &&
            typeof entry.name === "string" &&
            /\.zip$/i.test(entry.name)
        )
        .map((entry) => ({
            name: entry.name,
            displayName: getSoundPackDisplayName(entry.name),
            sha: typeof entry.sha === "string" ? entry.sha : ""
        }))
        .sort((left, right) =>
            left.displayName.localeCompare(right.displayName, undefined, {
                numeric: true,
                sensitivity: "base"
            })
        );
}

function buildSoundPackDownloadUrl(category, fileName, sha, collection) {
    const pathSegments = ["..", "sounds", category];

    if (collection === "individual") {
        pathSegments.push("individual");
    }

    pathSegments.push(fileName);

    const baseUrl = pathSegments
        .map((segment, index) => index === 0 ? segment : encodeURIComponent(segment))
        .join("/");

    const cacheVersion = sha ? sha : getRandomCacheBust();
    return baseUrl + "?v=" + encodeURIComponent(cacheVersion);
}

function getSoundListId(category, collection) {
    return category + (collection === "individual" ? "IndividualSoundList" : "SoundPackList");
}

function renderSoundPackCategory(category, collection, files) {
    const list = document.getElementById(getSoundListId(category, collection));
    if (!list) {
        return;
    }

    list.replaceChildren();

    const collectionLabel = getSoundCollectionLabel(collection);

    if (files.length === 0) {
        const emptyMessage = document.createElement("p");
        emptyMessage.className = "note sound-pack-empty";
        emptyMessage.textContent =
            "No " + category + " " + collectionLabel + " are currently available.";
        list.appendChild(emptyMessage);
        return;
    }

    for (const file of files) {
        const row = document.createElement("div");
        row.className = "sound-pack-row";

        const name = document.createElement("span");
        name.className = "sound-pack-name";
        name.textContent = file.displayName;

        const download = document.createElement("a");
        download.className = "app-link app-link-primary sound-pack-download";
        download.href = buildSoundPackDownloadUrl(category, file.name, file.sha, collection);
        download.setAttribute("download", file.name);
        download.textContent = "Download";
        download.setAttribute(
            "aria-label",
            "Download " + file.displayName + " " + category + " " +
                (collection === "individual" ? "individual sound" : "sound pack")
        );

        const preview = document.createElement("button");
        preview.type = "button";
        preview.className = "app-link sound-pack-preview";
        preview.textContent = "Preview";
        preview.setAttribute("aria-label", "Preview " + file.displayName);
        preview.addEventListener("click", async () => {
            preview.disabled = true;
            try {
                const { openSoundPreview } = await import("./audio/pmt-audio-simulator.js");
                await openSoundPreview({
                    url: download.href,
                    category,
                    profile: getSoundCategory(category).profile,
                    collection,
                    displayName: file.displayName,
                    fileName: file.name,
                    trigger: preview
                });
            } catch (error) {
                console.error("Sound preview could not open", error);
                window.alert("Sound preview could not open. The original download is still available.");
            } finally {
                preview.disabled = false;
            }
        });

        const actions = document.createElement("div");
        actions.className = "sound-pack-actions";
        actions.append(preview, download);
        row.append(name, actions);
        list.appendChild(row);
    }
}

function renderSoundPackError(category, collection, error) {
    const list = document.getElementById(getSoundListId(category, collection));
    if (!list) {
        return;
    }

    list.replaceChildren();

    const message = document.createElement("p");
    message.className = "note warn sound-pack-error";
    const collectionLabel = getSoundCollectionLabel(collection);

    if (error && (error.status === 403 || error.status === 429)) {
        message.textContent =
            "The " + collectionLabel + " list is temporarily unavailable because GitHub is limiting requests. " +
            "Please try again later.";
    } else {
        message.textContent =
            "The " + category + " " + collectionLabel + " list could not be loaded right now. Please try again.";
    }

    list.appendChild(message);
}

async function loadSoundPacks() {
    const status = document.getElementById("soundPacksStatus");
    if (status) {
        status.textContent = "Loading available sounds and sound packs…";
    }

    const collections = getSoundCategories().flatMap(({id,allowPacks}) =>
        [...(allowPacks ? [{category:id,collection:"pack"}] : []), {category:id,collection:"individual"}]);

    const results = await Promise.allSettled(
        collections.map((item) => loadSoundPackCategory(item.category, item.collection))
    );

    let failureCount = 0;

    results.forEach((result, index) => {
        const item = collections[index];

        if (result.status === "fulfilled") {
            renderSoundPackCategory(item.category, item.collection, result.value);
        } else {
            failureCount += 1;
            console.error(result.reason);
            renderSoundPackError(item.category, item.collection, result.reason);
        }
    });

    if (status) {
        if (failureCount === 0) {
            status.textContent =
                "Sound packs and individual sounds are listed automatically from the configured sound categories.";
        } else if (failureCount === collections.length) {
            status.textContent =
                "The sounds library could not be loaded right now. The rest of the installer is still available.";
        } else {
            status.textContent =
                "Some sounds could not be loaded right now. Available downloads are shown below.";
        }
    }
}

function renderSoundCategoryGroups() {
    const groups = document.getElementById("soundPackCategoryGroups");
    if (!groups) return;
    groups.replaceChildren();
    for (const category of getSoundCategories()) {
        const group = document.createElement("section"); group.className = "sound-pack-group";
        const header = document.createElement("div"); header.className = "sound-pack-group-header";
        const title = document.createElement("h3"); title.id = category.id+"SoundPackHeading";
        title.textContent = category.label+" sounds"; header.append(title);
        group.setAttribute("aria-labelledby",title.id);
        const image = document.createElement("img");
        image.src=category.profile==="individual" ? "general-sounds.png" : category.profile+"-engine.png";
        image.alt=category.profile==="individual" ? "" : category.profile+" locomotive illustration";
        image.className="sound-pack-category-art";
        image.width=160; image.height=72; header.append(image);
        group.append(header);
        for (const collection of [...(category.allowPacks ? ["pack"] : []),"individual"]) {
            const section=document.createElement("div");section.className="sound-library-subgroup";
            const heading=document.createElement("h4");heading.className="sound-library-subheading";
            heading.textContent=collection==="pack"?"Full Sound Packs":"Individual Sounds";
            const list=document.createElement("div");list.className="sound-pack-list";list.id=getSoundListId(category.id,collection);
            const note=document.createElement("p");note.className="note";note.textContent="Loading "+category.label+" "+getSoundCollectionLabel(collection)+"…";
            list.append(note);section.append(heading,list);group.append(section);
        }
        groups.append(group);
    }
}

function initializeSoundPacks() {
    const section = document.getElementById("soundPacksSection");
    if (!section) {
        return;
    }

    const loadWhenOpen = () => {
        if (!section.open || soundPacksLoadPromise) {
            return;
        }

        soundPacksLoadPromise = loadSoundPacks();
    };

    section.addEventListener("toggle", loadWhenOpen);
    loadWhenOpen();
}



const DOCUMENTATION_GITHUB_OWNER = "jamocle";
const DOCUMENTATION_GITHUB_REPOSITORY = "PoorMansThrottle-DIY";
const DOCUMENTATION_GITHUB_BRANCH = "main";
const DOCUMENTATION_REPOSITORY_DIRECTORY = "docs";
const DOCUMENTATION_QUERY_PARAMETER = "doc";
let documentationLoadPromise = null;
let documentationRequestId = 0;
let suppressDocumentationCloseHistory = false;

function getDocumentationDisplayName(fileName) {
    const normalizedName = fileName
        .replace(/\.md$/i, "")
        .replace(/[_-]+/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .replace(/\s+/g, " ")
        .trim();

    return normalizedName
        .split(" ")
        .map((word) => {
            if (/^[A-Z0-9]+$/.test(word) && /[A-Z]/.test(word)) {
                return word;
            }

            return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        })
        .join(" ");
}

function buildDocumentationContentsApiUrl() {
    return (
        "https://api.github.com/repos/" +
        encodeURIComponent(DOCUMENTATION_GITHUB_OWNER) +
        "/" +
        encodeURIComponent(DOCUMENTATION_GITHUB_REPOSITORY) +
        "/contents/" +
        encodeURIComponent(DOCUMENTATION_REPOSITORY_DIRECTORY) +
        "?ref=" +
        encodeURIComponent(DOCUMENTATION_GITHUB_BRANCH)
    );
}

function getRequestedDocumentationFileName() {
    const url = new URL(window.location.href);
    const value = url.searchParams.get(DOCUMENTATION_QUERY_PARAMETER);
    return value ? value.trim() : "";
}

function buildDocumentationPageUrl(fileName) {
    const url = new URL(window.location.href);
    url.searchParams.set(DOCUMENTATION_QUERY_PARAMETER, fileName);
    return url.pathname + url.search + url.hash;
}

function updateDocumentationHistory(fileName, mode) {
    const url = new URL(window.location.href);

    if (fileName) {
        url.searchParams.set(DOCUMENTATION_QUERY_PARAMETER, fileName);
    } else {
        url.searchParams.delete(DOCUMENTATION_QUERY_PARAMETER);
    }

    const nextUrl = url.pathname + url.search + url.hash;

    if (mode === "replace") {
        window.history.replaceState(null, "", nextUrl);
    } else {
        window.history.pushState(null, "", nextUrl);
    }
}

async function loadDocumentationFiles() {
    const response = await fetch(buildDocumentationContentsApiUrl(), { cache: "no-store" });

    if (!response.ok) {
        const error = new Error(
            "HTTP " + response.status + " while loading project documentation."
        );
        error.status = response.status;
        throw error;
    }

    const entries = await response.json();

    if (!Array.isArray(entries)) {
        throw new Error("Unexpected GitHub response while loading project documentation.");
    }

    return entries
        .filter((entry) =>
            entry &&
            entry.type === "file" &&
            typeof entry.name === "string" &&
            /\.md$/i.test(entry.name) &&
            typeof entry.html_url === "string" &&
            entry.html_url.startsWith("https://github.com/")
        )
        .map((entry) => ({
            name: entry.name,
            displayName: getDocumentationDisplayName(entry.name),
            url: entry.html_url
        }))
        .sort((left, right) =>
            left.name.localeCompare(right.name, undefined, {
                numeric: true,
                sensitivity: "base"
            })
        );
}

function clearDynamicDocumentationItems(list) {
    for (const item of list.querySelectorAll("[data-documentation-dynamic]")) {
        item.remove();
    }
}

function appendDocumentationMessage(list, message, isWarning) {
    const item = document.createElement("li");
    item.dataset.documentationDynamic = "true";
    item.className = isWarning ? "note warn" : "note";
    item.textContent = message;
    list.appendChild(item);
}

function setDocumentationViewerMessage(message, isWarning) {
    const target = document.getElementById("documentationContent");
    if (!target) {
        return;
    }

    target.replaceChildren();
    target.setAttribute("aria-busy", "false");

    const paragraph = document.createElement("p");
    paragraph.className = isWarning ? "note warn" : "note";
    paragraph.textContent = message;
    target.appendChild(paragraph);
}

function buildDocumentationMarkdownUrl(fileName) {
    const pathBase = window.location.pathname.includes("/PoorMansThrottle-DIY/")
        ? "/PoorMansThrottle-DIY"
        : "";

    return (
        pathBase +
        "/docs/" +
        encodeURIComponent(fileName) +
        "?v=" +
        encodeURIComponent(getRandomCacheBust())
    );
}

function showDocumentationNotFound(fileName) {
    const dialog = document.getElementById("documentationDialog");
    const title = document.getElementById("documentationDialogTitle");
    const status = document.getElementById("documentationStatus");
    const downloadButton = document.getElementById("downloadDocumentationButton");

    if (!dialog || !title || !status) {
        return;
    }

    documentationRequestId += 1;
    title.textContent = "Project documentation";
    status.textContent = "";
    if (downloadButton) {
        downloadButton.hidden = true;
        downloadButton.removeAttribute("href");
        downloadButton.removeAttribute("download");
    }
    setDocumentationViewerMessage(
        'The requested Markdown guide "' + fileName + '" was not found.',
        true
    );

    if (!dialog.open) {
        dialog.showModal();
    }
}


function createDocumentationHeadingSlug(value) {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
        .replace(/\s/g, "-");
}

function addDocumentationHeadingAnchors(root) {
    const usedIds = new Set();

    for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
        if (heading.id) {
            usedIds.add(heading.id);
            continue;
        }

        const baseId = createDocumentationHeadingSlug(heading.textContent || "");
        if (!baseId) {
            continue;
        }

        let headingId = baseId;
        let duplicateIndex = 0;

        while (usedIds.has(headingId)) {
            duplicateIndex += 1;
            headingId = baseId + "-" + duplicateIndex;
        }

        heading.id = headingId;
        usedIds.add(headingId);
    }
}

function getDocumentationFragmentDestination(root, fragment) {
    for (const element of root.querySelectorAll("[id]")) {
        if (element.id === fragment) {
            return element;
        }
    }

    return null;
}

function handleDocumentationFragmentClick(event, root) {
    if (!(event.target instanceof Element)) {
        return;
    }

    const link = event.target.closest('a[href^="#"]');
    if (!link || !root.contains(link)) {
        return;
    }

    const href = link.getAttribute("href");
    if (!href) {
        return;
    }

    // Documentation fragments belong to the modal viewer, not to home.html.
    // Always suppress the browser's native hash navigation so the underlying
    // page's section/hash synchronization cannot run.
    event.preventDefault();
    event.stopPropagation();

    if (href === "#") {
        return;
    }

    let fragment = href.slice(1);
    try {
        fragment = decodeURIComponent(fragment);
    } catch {
        // Use the raw fragment when it is not valid percent-encoding.
    }

    const destination = getDocumentationFragmentDestination(root, fragment);
    if (!destination) {
        return;
    }

    const containerTop = root.getBoundingClientRect().top;
    const destinationTop = destination.getBoundingClientRect().top;
    root.scrollTop += destinationTop - containerTop;
}

async function loadDocumentationFile(file, updateHistory = true) {
    const dialog = document.getElementById("documentationDialog");
    const title = document.getElementById("documentationDialogTitle");
    const status = document.getElementById("documentationStatus");
    const target = document.getElementById("documentationContent");
    const downloadButton = document.getElementById("downloadDocumentationButton");

    if (!dialog || !title || !status || !target) {
        return;
    }

    if (updateHistory && getRequestedDocumentationFileName() !== file.name) {
        updateDocumentationHistory(file.name, "push");
    }

    const requestId = ++documentationRequestId;

    title.textContent = file.displayName;
    status.textContent = "Loading " + file.displayName + "…";
    target.replaceChildren();
    target.setAttribute("aria-busy", "true");
    target.scrollTop = 0;
    if (downloadButton) {
        downloadButton.hidden = true;
        downloadButton.removeAttribute("href");
        downloadButton.removeAttribute("download");
    }

    if (!dialog.open) {
        dialog.showModal();
    }

    try {
        const markdownUrl = buildDocumentationMarkdownUrl(file.name);
        const response = await fetch(markdownUrl, {
            cache: "no-store"
        });

        if (!response.ok) {
            const error = new Error(
                "HTTP " + response.status + " while loading " + file.name + "."
            );
            error.status = response.status;
            throw error;
        }

        const markdown = await response.text();

        if (requestId !== documentationRequestId) {
            return;
        }

        if (!markdown.trim()) {
            status.textContent = "";
            setDocumentationViewerMessage(
                "The Markdown file loaded, but it appears to be empty.",
                true
            );
            return;
        }

        const renderedHtml = marked.parse(markdown);
        const template = document.createElement("template");
        template.innerHTML = renderedHtml;
        const absoluteMarkdownUrl = new URL(markdownUrl, window.location.href);

        addDocumentationHeadingAnchors(template.content);

        for (const image of template.content.querySelectorAll("img[src]")) {
            const source = image.getAttribute("src");
            if (!source) {
                continue;
            }

            try {
                image.setAttribute("src", new URL(source, absoluteMarkdownUrl).href);
            } catch {
                // Leave malformed image URLs unchanged so the browser can report them normally.
            }
        }

        for (const table of template.content.querySelectorAll("table")) {
            const container = document.createElement("div");
            container.className = "markdown-table-container";

            const scrollbar = document.createElement("div");
            scrollbar.className = "markdown-table-scrollbar";

            const scrollRange = document.createElement("input");
            scrollRange.className = "markdown-table-scroll-range";
            scrollRange.type = "range";
            scrollRange.min = "0";
            scrollRange.step = "1";
            scrollRange.value = "0";
            scrollRange.setAttribute("aria-label", "Scroll table horizontally");
            scrollbar.appendChild(scrollRange);

            const wrapper = document.createElement("div");
            wrapper.className = "markdown-table-wrap";

            table.parentNode.insertBefore(container, table);
            container.appendChild(scrollbar);
            container.appendChild(wrapper);
            wrapper.appendChild(table);

            const updateScrollRange = () => {
                const maximumScroll = Math.max(0, table.scrollWidth - wrapper.clientWidth);
                scrollRange.max = String(maximumScroll);
                scrollRange.value = String(Math.min(wrapper.scrollLeft, maximumScroll));
                scrollbar.hidden = maximumScroll === 0;
            };

            scrollRange.addEventListener("input", () => {
                wrapper.scrollLeft = Number(scrollRange.value);
            });

            wrapper.addEventListener("scroll", () => {
                scrollRange.value = String(wrapper.scrollLeft);
            });

            requestAnimationFrame(updateScrollRange);

            if ("ResizeObserver" in window) {
                const resizeObserver = new ResizeObserver(updateScrollRange);
                resizeObserver.observe(table);
                resizeObserver.observe(wrapper);
            }
        }

        target.replaceChildren(template.content);
        target.scrollTop = 0;
        status.textContent = "";
        if (downloadButton) {
            downloadButton.href = markdownUrl;
            downloadButton.setAttribute("download", file.name);
            downloadButton.hidden = false;
        }
    } catch (error) {
        if (requestId !== documentationRequestId) {
            return;
        }

        console.error(error);
        status.textContent = "";
        setDocumentationViewerMessage(
            "Unable to load " + file.displayName + ". Please try again later.",
            true
        );
    } finally {
        if (requestId === documentationRequestId) {
            target.setAttribute("aria-busy", "false");
        }
    }
}

function renderDocumentationFiles(files) {
    const list = document.getElementById("documentationList");
    if (!list) {
        return;
    }

    clearDynamicDocumentationItems(list);

    if (files.length === 0) {
        appendDocumentationMessage(
            list,
            "No Markdown documentation files are currently available.",
            false
        );
        return;
    }

    for (const file of files) {
        const item = document.createElement("li");
        item.dataset.documentationDynamic = "true";

        const link = document.createElement("a");
        link.className = "doc-link";
        link.href = buildDocumentationPageUrl(file.name);
        link.textContent = file.displayName;
        link.setAttribute("aria-haspopup", "dialog");
        link.setAttribute("aria-controls", "documentationDialog");
        link.addEventListener("click", (event) => {
            event.preventDefault();
            void loadDocumentationFile(file);
        });

        item.appendChild(link);
        list.appendChild(item);
    }
}

function renderDocumentationError(error) {
    const list = document.getElementById("documentationList");
    if (!list) {
        return;
    }

    clearDynamicDocumentationItems(list);

    const isRateLimited = error && (error.status === 403 || error.status === 429);
    appendDocumentationMessage(
        list,
        isRateLimited
            ? "The documentation list is temporarily unavailable because GitHub is limiting requests. Please try again later."
            : "The documentation list could not be loaded right now. Please try again later.",
        true
    );
}

async function loadDocumentation() {
    const list = document.getElementById("documentationList");
    if (!list) {
        return [];
    }

    clearDynamicDocumentationItems(list);
    appendDocumentationMessage(list, "Loading project documentation…", false);

    try {
        const files = await loadDocumentationFiles();
        renderDocumentationFiles(files);
        return files;
    } catch (error) {
        console.error(error);
        renderDocumentationError(error);
        return [];
    }
}

function ensureDocumentationLoaded() {
    if (!documentationLoadPromise) {
        documentationLoadPromise = loadDocumentation();
    }

    return documentationLoadPromise;
}

function initializeDocumentation() {
    const section = document.getElementById("documentationSection");
    const dialog = document.getElementById("documentationDialog");
    const closeButton = document.getElementById("closeDocumentationButton");
    const content = document.getElementById("documentationContent");

    if (!section || !dialog || !closeButton || !content) {
        return;
    }

    content.addEventListener(
        "click",
        (event) => {
            handleDocumentationFragmentClick(event, content);
        },
        true
    );

    const closeWithoutHistoryChange = () => {
        if (!dialog.open) {
            return;
        }

        documentationRequestId += 1;
        suppressDocumentationCloseHistory = true;
        dialog.close();
    };

    const synchronizeFromUrl = async () => {
        const requestedFileName = getRequestedDocumentationFileName();

        if (!requestedFileName) {
            closeWithoutHistoryChange();
            return;
        }

        section.open = true;

        const files = await ensureDocumentationLoaded();
        const file = files.find((candidate) => candidate.name === requestedFileName);

        if (!file) {
            showDocumentationNotFound(requestedFileName);
            return;
        }

        await loadDocumentationFile(file, false);
    };

    closeButton.addEventListener("click", () => {
        dialog.close();
    });

    dialog.addEventListener("close", () => {
        documentationRequestId += 1;

        if (suppressDocumentationCloseHistory) {
            suppressDocumentationCloseHistory = false;
            return;
        }

        if (getRequestedDocumentationFileName()) {
            updateDocumentationHistory("", "push");
        }
    });

    const loadWhenOpen = () => {
        if (!section.open) {
            return;
        }

        void ensureDocumentationLoaded();
    };

    section.addEventListener("toggle", loadWhenOpen);
    window.addEventListener("popstate", () => {
        void synchronizeFromUrl();
    });

    loadWhenOpen();
    void synchronizeFromUrl();
}



const SOUND_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
let soundUploadTurnstileWidgetId = null;
let soundUploadTurnstileToken = "";
let soundUploadScriptPromise = null;
let soundWorkbench = null;

function getSoundUploadConfig() {
    const config = window.PMT_SOUND_UPLOAD_CONFIG || {};

    return {
        apiUrl: typeof config.apiUrl === "string" ? config.apiUrl.trim().replace(/\/+$/, "") : "",
        turnstileSiteKey:
            typeof config.turnstileSiteKey === "string" ? config.turnstileSiteKey.trim() : ""
    };
}

function setSoundUploadStatus(message, type) {
    const target = document.getElementById("soundPackUploadStatus");
    if (!target) {
        return;
    }

    target.classList.remove("is-success", "is-error");

    if (type === "success") {
        target.classList.add("is-success");
    } else if (type === "error") {
        target.classList.add("is-error");
    }

    target.replaceChildren();

    const paragraph = document.createElement("p");
    paragraph.className = "note";

    if (type === "success") {
        const strong = document.createElement("strong");
        strong.textContent = "Thank you for contributing! ";
        paragraph.appendChild(strong);
    }

    paragraph.appendChild(document.createTextNode(message));
    target.appendChild(paragraph);
}

function setSoundUploadFormDisabled(disabled) {
    const form = document.getElementById("soundPackUploadForm");
    if (!form) {
        return;
    }

    form.classList.toggle("is-busy", disabled);

    soundWorkbench?.setBusy(disabled);
}

function loadTurnstileScript() {
    if (window.turnstile) {
        return Promise.resolve();
    }

    if (soundUploadScriptPromise) {
        return soundUploadScriptPromise;
    }

    soundUploadScriptPromise = new Promise((resolve, reject) => {
        const existing = document.querySelector('script[data-pmt-turnstile="true"]');
        if (existing) {
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => reject(new Error("Turnstile failed to load.")), {
                once: true
            });
            return;
        }

        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.pmtTurnstile = "true";
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener("error", () => reject(new Error("Turnstile failed to load.")), {
            once: true
        });
        document.head.appendChild(script);
    });

    return soundUploadScriptPromise;
}

function resetSoundUploadTurnstile() {
    soundUploadTurnstileToken = "";

    if (
        window.turnstile &&
        soundUploadTurnstileWidgetId !== null &&
        soundUploadTurnstileWidgetId !== undefined
    ) {
        window.turnstile.reset(soundUploadTurnstileWidgetId);
    }
}

async function initializeSoundUploadTurnstile(siteKey) {
    const target = document.getElementById("soundPackTurnstile");
    if (!target) {
        return;
    }

    await loadTurnstileScript();

    if (!window.turnstile) {
        throw new Error("Turnstile is unavailable.");
    }

    soundUploadTurnstileWidgetId = window.turnstile.render(target, {
        sitekey: siteKey,
        theme: "light",
        size: target.clientWidth > 0 && target.clientWidth < 300 ? "compact" : "normal",
        appearance: "interaction-only",
        callback: (token) => {
            soundUploadTurnstileToken = token;
        },
        "expired-callback": () => {
            soundUploadTurnstileToken = "";
        },
        "error-callback": () => {
            soundUploadTurnstileToken = "";
            setSoundUploadStatus(
                "Human verification could not be completed. Please refresh the page and try again.",
                "error"
            );
        }
    });
}

function updateSoundUploadNamePrompt() {
    const category = document.getElementById("soundPackCategory");
    const uploadType = document.getElementById("soundUploadType");
    const nameInput = document.getElementById("soundUploadName");
    const nameLabel = document.getElementById("soundUploadNameLabel");

    if (!category || !uploadType || !nameInput || !nameLabel) {
        return;
    }

    if (uploadType.value === "individual") {
        nameLabel.textContent = "What is this sound?";
        nameInput.placeholder = "Nathan K5LA";
        return;
    }

    if (uploadType.value === "pack") {
        nameLabel.textContent = "What is this sound pack?";
        nameInput.placeholder = getSoundCategory(category.value)?.profile === "steam" ? "ALCO Big Boy" : "EMD GP30";
        return;
    }

    nameLabel.textContent = "What are you uploading?";
    nameInput.placeholder = "Enter a sound or sound pack name";
}

async function submitSoundPack(event) {
    event.preventDefault();

    const config = getSoundUploadConfig();
    const form = document.getElementById("soundPackUploadForm");
    const category = document.getElementById("soundPackCategory");
    const uploadType = document.getElementById("soundUploadType");
    const nameInput = document.getElementById("soundUploadName");
    const fileInput = document.getElementById("soundPackFile");

    if (!form || !category || !uploadType || !nameInput || !fileInput) {
        return;
    }

    if (!config.apiUrl || !config.turnstileSiteKey) {
        setSoundUploadStatus(
            "Crowdsourcing uploads are not configured yet. Please try again later.",
            "error"
        );
        return;
    }

    if (!getSoundCategory(category.value)) {
        setSoundUploadStatus("Select a configured sound category before submitting.", "error");
        return;
    }

    if (!allowsCollection(category.value,uploadType.value)) {
        setSoundUploadStatus("Select a supported upload type for this category.", "error");
        uploadType.focus();
        return;
    }

    const soundName = nameInput.value.trim();

    if (!soundName) {
        setSoundUploadStatus("Enter a name for what you are uploading.", "error");
        nameInput.focus();
        return;
    }

    if (!soundWorkbench?.hasValidSubmission()) {
        setSoundUploadStatus("Prepare and validate your local sound files before submitting.", "error");
        return;
    }

    if (!soundUploadTurnstileToken) {
        setSoundUploadStatus(
            "Human verification is still being prepared. Please wait a moment and try again.",
            "error"
        );
        return;
    }

    setSoundUploadFormDisabled(true);
    setSoundUploadStatus("Preparing your ZIP and adding README.md…", "");

    try {
        const easternUploadTime = getEasternUploadTime(new Date());
        const preparedFile = await soundWorkbench.prepare({
            category: category.value,
            submissionType: uploadType.value,
            soundName,
            uploadedAtEastern: easternUploadTime.timestamp,
            easternTimeZoneAbbreviation: easternUploadTime.abbreviation
        });

        if (preparedFile.size <= 0 || preparedFile.size > SOUND_UPLOAD_MAX_BYTES) {
            throw new Error("The ZIP file must be 20 MB or smaller after README.md is added.");
        }

        const data = new FormData();
        data.append("category", category.value);
        data.append("submissionType", uploadType.value);
        data.append("soundName", soundName);
        data.append("file", preparedFile, preparedFile.name);
        data.append("turnstileToken", soundUploadTurnstileToken);

        setSoundUploadStatus("Uploading your sound submission…", "");

        if (!soundUploadTurnstileToken) throw new Error("Human verification expired. Please try again.");
        data.set("turnstileToken", soundUploadTurnstileToken);
        const response = await fetch(config.apiUrl + "/submit", {
            method: "POST",
            body: data,
            headers: {
                Accept: "application/json"
            }
        });

        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }

        if (!response.ok) {
            throw new Error(
                payload && typeof payload.message === "string"
                    ? payload.message
                    : "The upload could not be completed. Please try again."
            );
        }

        form.reset();
        soundWorkbench.reset();
        updateSoundUploadNamePrompt();
        resetSoundUploadTurnstile();

        setSoundUploadStatus(
            "Your sound upload was submitted successfully. It is not live yet. " +
            "Every submitted ZIP goes through a series of evaluations before it is approved " +
            "and added to the public sounds library.",
            "success"
        );
    } catch (error) {
        console.error(error);
        resetSoundUploadTurnstile();
        setSoundUploadStatus(
            error instanceof Error
                ? error.message
                : "The upload could not be completed. Please try again.",
            "error"
        );
    } finally {
        setSoundUploadFormDisabled(false);
        const scrollBody = document.getElementById("soundWorkbenchBody");
        if (scrollBody) scrollBody.scrollTop = 0;
    }
}

function initializeSoundPackCrowdsourcing() {
    const form = document.getElementById("soundPackUploadForm");
    const dialog = document.getElementById("soundWorkbenchDialog");
    const openButton = document.getElementById("soundWorkbenchOpen");
    const closeButton = document.getElementById("soundWorkbenchClose");
    const submitButton = document.getElementById("soundPackSubmitButton");
    const category = document.getElementById("soundPackCategory");
    const uploadType = document.getElementById("soundUploadType");

    if (!form || !dialog || !openButton || !closeButton || !submitButton || !category || !uploadType) {
        return;
    }

    const previousCategory = category.value;
    category.replaceChildren();
    const initialCategory = getSoundCategory(previousCategory) ? previousCategory : "";
    const placeholder = document.createElement("option"); placeholder.value=""; placeholder.textContent="Select sound category"; placeholder.defaultSelected=initialCategory==="";
    category.append(placeholder);
    for (const definition of getSoundCategories()) {
        const option = document.createElement("option"); option.value=definition.id; option.textContent=definition.label;
        option.defaultSelected=definition.id===initialCategory;
        category.append(option);
    }
    category.value = initialCategory;
    updateSoundUploadNamePrompt();

    soundWorkbench = mountSoundWorkbench(form, soundName => {
        const time = getEasternUploadTime(new Date());
        return {
            category: category.value, submissionType: uploadType.value, soundName,
            uploadedAtEastern: time.timestamp, easternTimeZoneAbbreviation: time.abbreviation
        };
    });
    category.addEventListener("change", updateSoundUploadNamePrompt);
    uploadType.addEventListener("change", updateSoundUploadNamePrompt);
    form.addEventListener("submit", submitSoundPack);
    updateSoundUploadNamePrompt();
    const config = getSoundUploadConfig();
    let turnstileInitialized = false;
    openButton.addEventListener("click", () => {
        if (!dialog.open) dialog.showModal();
        void prepareWhenOpen();
    });
    closeButton.addEventListener("click", () => {
        if (!closeButton.disabled && dialog.open) dialog.close();
    });
    dialog.addEventListener("cancel", event => {
        if (closeButton.disabled) event.preventDefault();
    });
    dialog.addEventListener("close", () => openButton.focus());
    form.addEventListener("pmt-workbench-step", () => void prepareWhenOpen());
    form.addEventListener("pmt-workbench-loading", () => {
        const status = document.getElementById("soundPackUploadStatus");
        if (status?.classList.contains("is-success"))
            setSoundUploadStatus(config.apiUrl && config.turnstileSiteKey ?
                "When your sounds are ready, submit them for review." :
                "Private preview and ZIP downloads are available.", "");
    });

    if (!config.apiUrl || !config.turnstileSiteKey) {
        setSoundUploadStatus(
            "Crowdsourcing submissions are being configured. Private preview and ZIP downloads are available.",
            ""
        );
        return;
    }

    async function prepareWhenOpen() {
        if (!dialog.open || form.getAttribute("data-step") !== "3" || turnstileInitialized || !config.apiUrl || !config.turnstileSiteKey) {
            return;
        }

        turnstileInitialized = true;
        soundWorkbench.setSubmissionAvailable(false);
        setSoundUploadStatus("Preparing secure upload…", "");

        try {
            await initializeSoundUploadTurnstile(config.turnstileSiteKey);
            soundWorkbench.setSubmissionAvailable(true);
            setSoundUploadStatus(
                "When your sounds are ready, choose Submit for review to share them.",
                ""
            );
        } catch (error) {
            console.error(error);
            soundWorkbench.setSubmissionAvailable(false);
            setSoundUploadStatus(
                "The secure upload service could not be prepared. Private preview and ZIP downloads are still available.",
                "error"
            );
        }
    }
}

function initializeWelcomeOverlay() {
    const dialog = document.getElementById("welcomeDialog");
    const closeX = document.getElementById("welcomeDialogCloseX");
    const continueButton = document.getElementById("welcomeDialogContinueButton");

    if (!dialog || !closeX || !continueButton || window.location.hash) {
        return;
    }

    const closeWelcomeOverlay = () => {
        if (dialog.open) {
            dialog.close();
        }
    };

    closeX.addEventListener("click", closeWelcomeOverlay);
    continueButton.addEventListener("click", closeWelcomeOverlay);

    if (!dialog.open) {
        dialog.showModal();
    }
}


const SECTION_URL_ATTRIBUTE = "data-section-url";

function getSectionUrlElements() {
    return Array.from(document.querySelectorAll(`details[${SECTION_URL_ATTRIBUTE}]`));
}

function getSectionUrlKey(section) {
    return section.getAttribute(SECTION_URL_ATTRIBUTE) || "";
}

function getRequestedSectionUrlKeys() {
    const rawHash = window.location.hash.slice(1);
    if (!rawHash) {
        return [];
    }

    return rawHash
        .split(",")
        .map((value) => {
            try {
                return decodeURIComponent(value).trim();
            } catch {
                return value.trim();
            }
        })
        .filter(Boolean);
}

function getSectionUrlParent(section) {
    return section.parentElement?.closest(`details[${SECTION_URL_ATTRIBUTE}]`) || null;
}

function openSectionUrlPath(section) {
    const parents = [];
    let parent = getSectionUrlParent(section);

    while (parent) {
        parents.push(parent);
        parent = getSectionUrlParent(parent);
    }

    for (let index = parents.length - 1; index >= 0; index -= 1) {
        parents[index].open = true;
    }

    section.open = true;
}

function isSectionEffectivelyOpen(section) {
    if (!section.open) {
        return false;
    }

    let parent = getSectionUrlParent(section);
    while (parent) {
        if (!parent.open) {
            return false;
        }

        parent = getSectionUrlParent(parent);
    }

    return true;
}

function updateSectionUrlFromOpenState() {
    const url = new URL(window.location.href);
    const openKeys = getSectionUrlElements()
        .filter(isSectionEffectivelyOpen)
        .map(getSectionUrlKey)
        .filter(Boolean);

    url.hash = openKeys.length > 0 ? openKeys.map(encodeURIComponent).join(",") : "";
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

const FAQ_SHARE_LONG_PRESS_MS = 650;
const FAQ_SHARE_MOVE_TOLERANCE_PX = 12;

function buildFaqShareUrl(sectionKey) {
    const url = new URL("faq.html", window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("faq", sectionKey);
    return url.toString();
}

function getFaqCopyNotice() {
    let notice = document.getElementById("faqCopyNotice");
    if (notice) {
        return notice;
    }

    notice = document.createElement("div");
    notice.id = "faqCopyNotice";
    notice.className = "faq-copy-notice";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    notice.setAttribute("aria-atomic", "true");
    document.body.appendChild(notice);
    return notice;
}

function showFaqCopyNotice(message, isError = false) {
    const notice = getFaqCopyNotice();
    notice.textContent = message;
    notice.classList.toggle("faq-copy-notice-error", isError);

    if (notice.hideTimeoutId) {
        window.clearTimeout(notice.hideTimeoutId);
    }

    notice.classList.add("faq-copy-notice-visible");
    notice.hideTimeoutId = window.setTimeout(() => {
        notice.classList.remove("faq-copy-notice-visible");
        notice.hideTimeoutId = 0;
    }, 2200);
}

function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        return navigator.clipboard.writeText(text);
    }

    return new Promise((resolve, reject) => {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();

        let copied = false;
        try {
            copied = document.execCommand("copy");
        } catch {
            copied = false;
        }

        textarea.remove();

        if (copied) {
            resolve();
        } else {
            reject(new Error("Clipboard copy is not available."));
        }
    });
}

function initializeFaqLongPressLinks() {
    const summaries = document.querySelectorAll(
        `details.subsection[${SECTION_URL_ATTRIBUTE}^="faq-"] > summary`
    );

    for (const summary of summaries) {
        const section = summary.parentElement;
        if (!(section instanceof HTMLDetailsElement)) {
            continue;
        }

        let activePointerId = null;
        let activePointerType = "";
        let pointerStartX = 0;
        let pointerStartY = 0;
        let pointerStartTime = 0;
        let pointerMoved = false;
        let suppressNextClick = false;

        const resetPointer = () => {
            activePointerId = null;
            activePointerType = "";
            pointerMoved = false;
        };

        summary.addEventListener("pointerdown", (event) => {
            if (
                !event.isPrimary ||
                (event.pointerType === "mouse" && event.button !== 0)
            ) {
                return;
            }

            activePointerId = event.pointerId;
            activePointerType = event.pointerType;
            pointerStartX = event.clientX;
            pointerStartY = event.clientY;
            pointerStartTime = performance.now();
            pointerMoved = false;
        });

        summary.addEventListener("pointermove", (event) => {
            if (event.pointerId !== activePointerId || pointerMoved) {
                return;
            }

            const deltaX = event.clientX - pointerStartX;
            const deltaY = event.clientY - pointerStartY;
            const distance = Math.hypot(deltaX, deltaY);

            if (distance > FAQ_SHARE_MOVE_TOLERANCE_PX) {
                pointerMoved = true;
            }
        });

        summary.addEventListener("pointerup", (event) => {
            if (event.pointerId !== activePointerId) {
                return;
            }

            const pressDuration = performance.now() - pointerStartTime;
            const isLongPress =
                !pointerMoved &&
                pressDuration >= FAQ_SHARE_LONG_PRESS_MS;

            resetPointer();

            if (!isLongPress) {
                return;
            }

            const sectionKey = getSectionUrlKey(section);
            if (!sectionKey.startsWith("faq-")) {
                return;
            }

            suppressNextClick = true;
            window.setTimeout(() => {
                suppressNextClick = false;
            }, 0);

            const shareUrl = buildFaqShareUrl(sectionKey);
            copyTextToClipboard(shareUrl)
                .then(() => {
                    showFaqCopyNotice("FAQ link copied.");
                })
                .catch(() => {
                    showFaqCopyNotice("Could not copy FAQ link.", true);
                });
        });

        summary.addEventListener("pointercancel", resetPointer);

        summary.addEventListener("contextmenu", (event) => {
            if (
                activePointerId !== null &&
                activePointerType === "touch"
            ) {
                event.preventDefault();
            }
        });

        summary.addEventListener(
            "click",
            (event) => {
                if (!suppressNextClick) {
                    return;
                }

                suppressNextClick = false;
                event.preventDefault();
                event.stopPropagation();
            },
            true
        );
    }
}

function initializeSectionUrls() {
    const sections = getSectionUrlElements();
    if (sections.length === 0) {
        return;
    }

    const sectionsByKey = new Map(
        sections
            .map((section) => [getSectionUrlKey(section), section])
            .filter(([key]) => Boolean(key))
    );

    let applyingHash = false;

    const synchronizeFromHash = () => {
        const requestedKeys = getRequestedSectionUrlKeys();
        const requestedSections = requestedKeys
            .map((key) => sectionsByKey.get(key))
            .filter(Boolean);

        if (requestedKeys.length === 0) {
            updateSectionUrlFromOpenState();
            return;
        }

        if (requestedSections.length === 0) {
            updateSectionUrlFromOpenState();
            return;
        }

        applyingHash = true;

        for (const section of sections) {
            section.open = false;
        }

        for (const section of requestedSections) {
            openSectionUrlPath(section);
        }

        updateSectionUrlFromOpenState();

        window.setTimeout(() => {
            applyingHash = false;
        }, 0);

        const scrollTargetSection = requestedSections[requestedSections.length - 1];
        window.requestAnimationFrame(() => {
            scrollTargetSection.scrollIntoView({ block: "start" });
        });
    };

    for (const section of sections) {
        section.addEventListener("toggle", () => {
            if (!applyingHash) {
                updateSectionUrlFromOpenState();
            }
        });
    }

    window.addEventListener("hashchange", synchronizeFromHash);
    synchronizeFromHash();
}



function initializeFaqTableScrollbars() {
    for (const container of document.querySelectorAll(".faq-table-container")) {
        const scrollbar = container.querySelector(".faq-table-scrollbar");
        const scrollRange = container.querySelector(".faq-table-scroll-range");
        const wrapper = container.querySelector(".faq-table-wrap");
        const table = wrapper?.querySelector("table");

        if (!scrollbar || !scrollRange || !wrapper || !table) {
            continue;
        }

        const updateScrollRange = () => {
            const maximumScroll = Math.max(0, table.scrollWidth - wrapper.clientWidth);
            scrollRange.max = String(maximumScroll);
            scrollRange.value = String(Math.min(wrapper.scrollLeft, maximumScroll));
            scrollbar.hidden = maximumScroll === 0;
        };

        scrollRange.addEventListener("input", () => {
            wrapper.scrollLeft = Number(scrollRange.value);
        });

        wrapper.addEventListener("scroll", () => {
            scrollRange.value = String(wrapper.scrollLeft);
        });

        requestAnimationFrame(updateScrollRange);

        if ("ResizeObserver" in window) {
            const resizeObserver = new ResizeObserver(updateScrollRange);
            resizeObserver.observe(table);
            resizeObserver.observe(wrapper);
        }
    }
}

async function initialize() {
    initializeWelcomeOverlay();
    initializeSectionUrls();
    initializeFaqLongPressLinks();
    initializeFaqTableScrollbars();
    await updateFirmwareInstaller();
    await updateHidFirmwareInstaller();
    await updatePmeFirmwareInstaller();
    initializeDocumentation();
    try {
        await loadSoundCategories();
        renderSoundCategoryGroups();
        initializeSoundPacks();
        initializeSoundPackCrowdsourcing();
    } catch (error) {
        console.error(error);
        const status = document.getElementById("soundPacksStatus");
        if (status) status.textContent = "Sound categories are unavailable. Refresh the page to try again.";
        const form = document.getElementById("soundPackUploadForm");
        if (form) for (const control of form.querySelectorAll("input,select,button")) control.disabled=true;
        setSoundUploadStatus("Sound category configuration could not be loaded. No submission is possible.", "error");
    }
    initializeChangelog();
    appendCacheBusterToAnchors();
    await loadAndroidGuide();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize);
} else {
    initialize();
}
window.addEventListener("pagehide", () => {
    for (const button of document.querySelectorAll("esp-web-install-button")) {
        clearInstallButtonManifest(button);
    }
});
