import { marked } from 'marked';
import { trackReadMoreClick, trackFaceNoteSave, trackModalOpen, trackModalAction } from './services/analytics';
import { getCurrentUser } from './services/auth';
import type { FaceStatus } from './services/progress-storage';
import { geometryIndexToPriority } from './face-placement-map';

// Configure marked options for security and link behavior
marked.use({
    breaks: true, // Enable line breaks
    gfm: true, // GitHub Flavored Markdown
    renderer: {
        link(token: any): string {
            const titleAttr = token.title ? ` title="${token.title}"` : '';
            return `<a href="${token.href}"${titleAttr} target="_blank" rel="noopener noreferrer">${token.text}</a>`;
        }
    }
});

export interface ModalElements {
    modal: HTMLDivElement;
    closeButton: HTMLSpanElement;
    modalTitle: HTMLHeadingElement;
    existingTextElement: HTMLParagraphElement;
    descriptionPreview: HTMLDivElement;
    faceNameDisplay: HTMLDivElement;
    viewMode: HTMLDivElement;
    editMode: HTMLDivElement;
    editButton: HTMLButtonElement;
    cancelEditButton: HTMLButtonElement;
    nameInput: HTMLInputElement;
    descInput: HTMLTextAreaElement;
    readMoreUrlInput: HTMLInputElement;
    readMoreLink: HTMLAnchorElement;
    readMoreContainer: HTMLDivElement;
    saveButton: HTMLButtonElement;
    resetButton: HTMLButtonElement;
    clearButton: HTMLButtonElement;
    // Progress tracking elements
    progressContainer: HTMLDivElement;
    progressNotDone: HTMLButtonElement;
    progressInProgress: HTMLButtonElement;
    progressCompleted: HTMLButtonElement;
    progressSaving: HTMLDivElement;
    // Share button (copies a deep link to the current face)
    shareButton?: HTMLButtonElement;
}

// Hooks fired when the face modal is shown/hidden (used for URL sync and rotation pause)
export interface ModalHooks {
    onModalShown?: (faceIndex: number) => void;
    onModalHidden?: () => void;
}

/**
 * Build a shareable deep link that opens the site with the given face's
 * explanatory dialog open. Uses the placement priority (Face #N shown in
 * the UI) as the `?face=` parameter.
 */
export function buildFaceShareUrl(faceIndex: number): string {
    const priority = geometryIndexToPriority(faceIndex) ?? faceIndex + 1;
    const params = new URLSearchParams(window.location.search);
    params.set('face', String(priority));
    return `${window.location.origin}${window.location.pathname}?${params.toString()}`;
}

/** Copy text to clipboard, with a fallback for non-secure contexts. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // fall through to legacy path
    }
    try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.top = '-1000px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        return ok;
    } catch {
        return false;
    }
}


export interface FaceData {
    name?: string;
    description?: string;
    readMoreUrl?: string;
}

let currentFaceIndex: number | null = null;
// Ensure callbacks are properly typed
let onSaveCallback: (faceIndex: number, data: FaceData) => void = () => { };
let onResetCallback: (faceIndex: number) => void = () => { };
let onClearCallback: (faceIndex: number) => void = () => { };
let modalHooks: ModalHooks = {};

function hideModal(elements: ModalElements): void {
    elements.modal.style.display = 'none';
    if (modalHooks.onModalHidden) {
        modalHooks.onModalHidden();
    }
}


export function initModal(
    elements: ModalElements,
    saveCallback: (faceIndex: number, data: FaceData) => void,
    resetCallback: (faceIndex: number) => void,
    clearCallback: (faceIndex: number) => void,
    hooks?: ModalHooks
): void {
    onSaveCallback = saveCallback;
    onResetCallback = resetCallback;
    onClearCallback = clearCallback;
    modalHooks = hooks ?? {};

    elements.closeButton.onclick = () => {
        hideModal(elements);
        // Reset to view mode when closing
        elements.viewMode.style.display = 'block';
        elements.editMode.style.display = 'none';
        currentFaceIndex = null; // Reset current face index
    };

    if (elements.shareButton) {
        const originalHtml = elements.shareButton.innerHTML;
        let feedbackTimer: number | undefined;
        elements.shareButton.onclick = async () => {
            if (currentFaceIndex === null) return;
            const user = getCurrentUser();
            trackModalAction('share_face_link', currentFaceIndex, user?.uid || null);
            const url = buildFaceShareUrl(currentFaceIndex);
            const copied = await copyTextToClipboard(url);
            // Brief visual feedback
            elements.shareButton!.innerHTML = copied
                ? '<span class="share-copied">✓ Copied</span>'
                : '<span class="share-failed">Copy failed</span>';
            if (feedbackTimer !== undefined) window.clearTimeout(feedbackTimer);
            feedbackTimer = window.setTimeout(() => {
                if (elements.shareButton) {
                    elements.shareButton.innerHTML = originalHtml;
                }
            }, 1500);
        };
    }

    elements.editButton.onclick = () => {
        // Track edit button click
        const user = getCurrentUser();
        trackModalAction('edit_clicked', currentFaceIndex, user?.uid || null);

        // Switch to edit mode
        elements.viewMode.style.display = 'none';
        elements.editMode.style.display = 'block';
    };

    elements.cancelEditButton.onclick = () => {
        // Track cancel button click
        const user = getCurrentUser();
        trackModalAction('cancel_edit', currentFaceIndex, user?.uid || null);

        // Switch back to view mode without saving
        elements.viewMode.style.display = 'block';
        elements.editMode.style.display = 'none';
    };

    elements.saveButton.onclick = () => {
        console.log("Save button clicked. Current face index:", currentFaceIndex);
        if (currentFaceIndex !== null) {
            try {
                const faceData: FaceData = {
                    name: elements.nameInput.value.trim() || undefined,
                    description: elements.descInput.value.trim() || undefined,
                    readMoreUrl: elements.readMoreUrlInput.value.trim() || undefined
                };

                // Track face note save in analytics
                const user = getCurrentUser();
                trackFaceNoteSave(
                    currentFaceIndex,
                    !!faceData.name,
                    !!faceData.description,
                    !!faceData.readMoreUrl,
                    user?.uid || null
                );

                onSaveCallback(currentFaceIndex, faceData);
                // Switch back to view mode after saving
                elements.viewMode.style.display = 'block';
                elements.editMode.style.display = 'none';
            } catch (error) {
                console.error("Error during onSaveCallback:", error);
            }
            hideModal(elements); // This should hide it
            // currentFaceIndex = null; // Reset after save
        } else {
            console.warn("Save button clicked but currentFaceIndex is null.");
            // Still hide the modal if it was somehow shown without a faceIndex
            hideModal(elements);
        }
    };

    elements.resetButton.onclick = () => {
        if (currentFaceIndex !== null) {
            // Track reset button click
            const user = getCurrentUser();
            trackModalAction('reset_to_default', currentFaceIndex, user?.uid || null);

            try {
                onResetCallback(currentFaceIndex);
            } catch (error) {
                console.error("Error during onResetCallback:", error);
            }
            // Modal will be closed by the callback which will trigger showModal again
            hideModal(elements);
        }
    };

    elements.clearButton.onclick = () => {
        if (currentFaceIndex !== null) {
            // Track clear button click
            const user = getCurrentUser();
            trackModalAction('clear_notes', currentFaceIndex, user?.uid || null);

            try {
                onClearCallback(currentFaceIndex);
            } catch (error) {
                console.error("Error during onClearCallback:", error);
            }
            elements.nameInput.value = '';
            elements.descInput.value = '';
            elements.existingTextElement.textContent = 'No notes yet.';
            // Optionally, keep modal open to save the cleared state, or close it:
            // elements.modal.style.display = 'none';
            // currentFaceIndex = null; // Reset if closing
        }
    };

    window.onclick = (event) => {
        if (event.target === elements.modal) {
            hideModal(elements);
            currentFaceIndex = null; // Reset current face index
        }
    };
}

export function showModal(
    elements: ModalElements,
    faceIndex: number,
    existingData: FaceData | undefined
): void {
    currentFaceIndex = faceIndex; // Set the current face index
    console.log("Showing modal for Face #", faceIndex + 1, "(Geo Index:", faceIndex, ")");

    // Track modal open in analytics
    const user = getCurrentUser();
    trackModalOpen(faceIndex, user?.uid || null);

    // Defensive checks
    if (!elements.nameInput) {
        console.error('nameInput element is undefined');
        return;
    }
    if (!elements.descInput) {
        console.error('descInput element is undefined');
        return;
    }

    elements.modalTitle.textContent = `Face ${faceIndex + 1}`; // User-friendly 1-based index

    // Ensure we start in view mode
    elements.viewMode.style.display = 'block';
    elements.editMode.style.display = 'none';

    // Populate VIEW MODE fields
    // Display face name
    const nameDisplay = elements.faceNameDisplay.querySelector('strong');
    if (nameDisplay) {
        if (existingData?.name && existingData.name.trim() !== '') {
            nameDisplay.textContent = existingData.name;
            elements.faceNameDisplay.style.display = 'block';
        } else {
            elements.faceNameDisplay.style.display = 'none';
        }
    }

    // Render description as markdown in preview area
    if (existingData?.description && existingData.description.trim() !== '') {
        // Use parse() synchronously - it returns a string when no async extensions are used
        const parseResult = marked.parse(existingData.description);
        const markdownHtml = typeof parseResult === 'string' ? parseResult : '';
        elements.descriptionPreview.innerHTML = markdownHtml;
        elements.descriptionPreview.style.display = 'block';
    } else {
        elements.descriptionPreview.innerHTML = '<em style="color: #999;">No description yet.</em>';
        elements.descriptionPreview.style.display = 'block';
    }

    // Show/hide Read More link based on whether URL exists
    if (existingData?.readMoreUrl && existingData.readMoreUrl.trim() !== '') {
        elements.readMoreContainer.style.display = 'block';
        elements.readMoreLink.href = existingData.readMoreUrl;

        // Add click tracking to Read More link (onclick overwrites previous handler)
        elements.readMoreLink.onclick = (e) => {
            const user = getCurrentUser();
            trackReadMoreClick(currentFaceIndex!, existingData.readMoreUrl!, user?.uid || null);
            // Allow default behavior (link opens in new tab)
        };
    } else {
        elements.readMoreContainer.style.display = 'none';
        elements.readMoreLink.href = '';
        elements.readMoreLink.onclick = null;
    }

    // Populate EDIT MODE fields (for when user clicks Edit)
    elements.nameInput.value = existingData?.name || '';
    elements.descInput.value = existingData?.description || '';
    elements.readMoreUrlInput.value = existingData?.readMoreUrl || '';

    elements.modal.style.display = 'flex';

    if (modalHooks.onModalShown) {
        modalHooks.onModalShown(faceIndex);
    }
}

// --- Progress UI Functions ---

// Update the progress UI to reflect the current status
export function updateProgressUI(elements: ModalElements, status: FaceStatus): void {
    // Remove active class from all buttons
    elements.progressNotDone.classList.remove('active');
    elements.progressInProgress.classList.remove('active');
    elements.progressCompleted.classList.remove('active');

    // Add active class to the current status button
    switch (status) {
        case 'not-done':
            elements.progressNotDone.classList.add('active');
            break;
        case 'in-progress':
            elements.progressInProgress.classList.add('active');
            break;
        case 'completed':
            elements.progressCompleted.classList.add('active');
            break;
    }
}

// Show the progress loading/saving indicator
export function showProgressSaving(elements: ModalElements): void {
    if (elements.progressSaving) {
        elements.progressSaving.style.display = 'block';
    }
}

// Hide the progress loading/saving indicator
export function hideProgressSaving(elements: ModalElements): void {
    if (elements.progressSaving) {
        elements.progressSaving.style.display = 'none';
    }
}

// Show the progress container (only for authenticated users)
export function showProgressContainer(elements: ModalElements): void {
    if (elements.progressContainer) {
        elements.progressContainer.style.display = 'block';
    }
}

// Hide the progress container
export function hideProgressContainer(elements: ModalElements): void {
    if (elements.progressContainer) {
        elements.progressContainer.style.display = 'none';
    }
}

// Get current face index (for use by progress tracking)
export function getCurrentFaceIndex(): number | null {
    return currentFaceIndex;
}
