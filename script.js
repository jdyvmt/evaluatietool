import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, setDoc, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyBam3B7hYra1C51WBHXlcupRHx99bsJtcw",
    authDomain: "evaluatietool-dbb5e.firebaseapp.com",
    projectId: "evaluatietool-dbb5e",
    storageBucket: "evaluatietool-dbb5e.firebasestorage.app",
    messagingSenderId: "665576535622",
    appId: "1:665576535622:web:ac29df6b1e4b8c26adfc47"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
const db = getFirestore(app);

const LEVEL_COLOR_OPTIONS = [
    { label: "Groen", value: "#04c55c" },
    { label: "Lichtgroen", value: "#9eee45" },
    { label: "Geel", value: "#ffda1c" },
    { label: "Oranje", value: "#ffb01a" },
    { label: "Rood", value: "#ff3334" },
    { label: "Zwart", value: "#000000" },
    { label: "Wit", value: "#ffffff" },
    { label: "Kleurloos", value: "" }
];

let state = {
    assignments: [],
    classes: [],
    class_groups: [],
    students: [],
    evaluations: []
};

let isInitialized = false;
let dataLoadedForCurrentUser = false;

let selectedAssignmentId = null;
let selectedClassId = null;
let selectedStudentId = null;
let editingAssignmentId = null;
let editingClassGroupId = null;
let draftGroupClassIds = [];
let currentEvaluationId = null;
let isRetake = false;
let hasUnsavedEvaluationChanges = false;

let timerSeconds = 0;
let timerInterval = null;
let timerRunning = false;

let filterUnevaluated = false;
let selectedDetailStudentId = null;

document.addEventListener("DOMContentLoaded", () => {
    setupAuthEvents();
    setupNavigation();
    setupEvaluationEvents();
    setupAssignmentEvents();
    setupStudentEvents();
    setupExportEvents();
    setupUnsavedGuard();
    isInitialized = true;

    onAuthStateChanged(auth, async (user) => {
        const authGate = document.getElementById("authGate");
        const appShell = document.getElementById("appShell");
        const userLabel = document.getElementById("authUserLabel");
        const logoutBtn = document.getElementById("googleLogoutBtn");

        if (user) {
            authGate?.classList.add("hidden");
            appShell?.classList.remove("hidden");
            if (userLabel) {
                userLabel.textContent = user.displayName || "Ingelogd";
                userLabel.classList.remove("hidden");
            }
            logoutBtn?.classList.remove("hidden");

            if (!dataLoadedForCurrentUser) {
                try {
                    await loadFromFirebase();
                    dataLoadedForCurrentUser = true;
                    setConnectionStatus(true);
                } catch (error) {
                    console.error("Firebase kon niet worden geladen:", error);
                    setConnectionStatus(false);
                    showToast("Database kon niet worden geladen. Controleer je rechten of verbinding.");
                } finally {
                    renderAll();
                }
            } else {
                renderAll();
            }
        } else {
            dataLoadedForCurrentUser = false;
            state = {
                assignments: [],
                classes: [],
                class_groups: [],
                students: [],
                evaluations: []
            };
            setEvaluationDirty(false);
            resetTimer();
            appShell?.classList.add("hidden");
            authGate?.classList.remove("hidden");
            if (userLabel) {
                userLabel.textContent = "";
                userLabel.classList.add("hidden");
            }
            logoutBtn?.classList.add("hidden");
            setConnectionStatus(false);
        }
    });
});

function setupAuthEvents() {
    const loginBtn = document.getElementById("googleLoginBtn");
    const logoutBtn = document.getElementById("googleLogoutBtn");
    const errorEl = document.getElementById("authErrorMsg");

    loginBtn?.addEventListener("click", async () => {
        if (errorEl) {
            errorEl.textContent = "";
            errorEl.classList.add("hidden");
        }
        loginBtn.disabled = true;
        try {
            await signInWithPopup(auth, googleProvider);
        } catch (error) {
            console.error("Google login mislukt:", error);
            if (errorEl) {
                errorEl.textContent = "Inloggen met Google is niet gelukt. Probeer het opnieuw.";
                errorEl.classList.remove("hidden");
            }
        } finally {
            loginBtn.disabled = false;
        }
    });

    logoutBtn?.addEventListener("click", async () => {
        if (!confirmDiscardUnsavedEvaluation()) return;
        setEvaluationDirty(false);
        try {
            await signOut(auth);
            showToast("Je bent uitgelogd.");
        } catch (error) {
            console.error("Uitloggen mislukt:", error);
            showToast("Uitloggen mislukt.");
        }
    });
}

function setEvaluationDirty(dirty) {
    hasUnsavedEvaluationChanges = Boolean(dirty);
    const badge = document.getElementById("unsavedIndicator");
    if (badge) {
        badge.classList.toggle("hidden", !hasUnsavedEvaluationChanges);
    }
}

function confirmDiscardUnsavedEvaluation() {
    if (!hasUnsavedEvaluationChanges) return true;
    return confirm("Je hebt niet-opgeslagen wijzigingen in deze evaluatie. Wil je doorgaan zonder op te slaan?");
}

function setupUnsavedGuard() {
    window.addEventListener("beforeunload", (e) => {
        if (!hasUnsavedEvaluationChanges) return;
        e.preventDefault();
        e.returnValue = "";
    });
}

async function loadFromFirebase() {
    const collections = ["assignments", "classes", "class_groups", "students", "evaluations"];
    const results = await Promise.all(
        collections.map(async (name) => {
            const snap = await getDocs(collection(db, name));
            return { name, data: snap.docs.map(d => ({ id: d.id, ...d.data() })) };
        })
    );
    results.forEach(r => state[r.name] = r.data);
}

function setConnectionStatus(online) {
    const dot = document.getElementById("connectionDot");
    const text = document.getElementById("connectionText");
    if (!dot || !text) return;
    if (online) {
        dot.classList.add("online");
        text.textContent = "Online database";
    } else {
        dot.classList.remove("online");
        text.textContent = "Niet verbonden";
    }
}

function createId(prefix = "") {
    return prefix + Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

async function dbInsert(col, obj) {
    const id = obj.id || createId();
    const ref = doc(db, col, id);
    const data = { ...obj, id };
    await setDoc(ref, data);
    return data;
}

async function dbUpdate(col, id, obj) {
    const ref = doc(db, col, id);
    await updateDoc(ref, obj);
    return { ...obj, id };
}

async function dbDelete(col, id) {
    await deleteDoc(doc(db, col, id));
}

function isGroupSelection(selectionId) {
    if (!selectionId) return false;
    return state.class_groups.some(g => g.id === selectionId);
}

function getOrderedClassIdsForSelection(selectionId) {
    if (!selectionId) return [];
    const group = state.class_groups.find(g => g.id === selectionId);
    if (group) {
        return (group.class_ids || []).filter(cid => state.classes.some(c => c.id === cid));
    }
    return state.classes.some(c => c.id === selectionId) ? [selectionId] : [];
}

function getStudentsForSelection(selectionId) {
    if (!selectionId) return [];
    const group = state.class_groups.find(g => g.id === selectionId);
    if (group) {
        const orderedStudents = [];
        (group.class_ids || []).forEach(cid => {
            const classStudents = state.students
                .filter(s => s.class_id === cid)
                .sort(compareByLastName);
            orderedStudents.push(...classStudents);
        });
        return orderedStudents;
    }
    return state.students
        .filter(s => s.class_id === selectionId)
        .sort(compareByLastName);
}

function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return null;
    const clean = hex.replace("#", "").trim();
    if (clean.length !== 6) return null;
    const num = parseInt(clean, 16);
    if (Number.isNaN(num)) return null;
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function getContrastTextColor(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return luminance < 0.52 ? "#ffffff" : "#171821";
}

function setupNavigation() {
    document.querySelectorAll(".nav-button").forEach((button) => {
        button.addEventListener("click", () => {
            const currentActive = document.querySelector(".nav-button.active");
            if (currentActive?.dataset.page === "evaluations" && button.dataset.page !== "evaluations") {
                if (!confirmDiscardUnsavedEvaluation()) return;
                setEvaluationDirty(false);
            }

            document.querySelectorAll(".nav-button").forEach(btn => btn.classList.remove("active"));
            document.querySelectorAll(".page").forEach(page => page.classList.remove("active-page"));
            button.classList.add("active");
            const target = document.getElementById(button.dataset.page);
            if (target) target.classList.add("active-page");
        });
    });
}

function setupEvaluationEvents() {
    document.getElementById("evaluationAssignment")?.addEventListener("change", (e) => {
        if (!confirmDiscardUnsavedEvaluation()) {
            e.target.value = selectedAssignmentId || "";
            return;
        }
        selectedAssignmentId = e.target.value || null;
        currentEvaluationId = null;
        isRetake = false;
        setEvaluationDirty(false);
        resetTimer();
        renderEvaluationStudents();
        renderEvaluationForm();
    });

    document.getElementById("evaluationClass")?.addEventListener("change", (e) => {
        if (!confirmDiscardUnsavedEvaluation()) {
            e.target.value = selectedClassId || "";
            return;
        }
        selectedClassId = e.target.value || null;
        selectedStudentId = null;
        currentEvaluationId = null;
        isRetake = false;
        setEvaluationDirty(false);
        resetTimer();
        renderEvaluationStudents();
        renderEvaluationForm();
    });

    document.getElementById("studentSearch")?.addEventListener("input", () => renderEvaluationStudents());
    
    document.getElementById("filterUnevaluated")?.addEventListener("click", (e) => {
        filterUnevaluated = !filterUnevaluated;
        e.currentTarget.classList.toggle("active", filterUnevaluated);
        renderEvaluationStudents();
    });

    document.getElementById("retakeButton")?.addEventListener("click", startRetake);
    document.getElementById("saveEvaluation")?.addEventListener("click", () => saveEvaluation(false));
    document.getElementById("saveAndNextEvaluation")?.addEventListener("click", () => saveEvaluation(true));
    document.getElementById("exportStudent")?.addEventListener("click", exportSelectedStudent);
    document.getElementById("exportClass")?.addEventListener("click", exportSelectedClass);

    document.getElementById("toggleHistory")?.addEventListener("click", () => {
        document.getElementById("evaluationHistory")?.classList.toggle("hidden");
    });

    document.getElementById("timerToggle")?.addEventListener("click", toggleTimer);
    document.getElementById("timerReset")?.addEventListener("click", resetTimer);

    document.getElementById("prevStudentBtn")?.addEventListener("click", () => navigateStudent(-1));
    document.getElementById("nextStudentBtn")?.addEventListener("click", () => navigateStudent(1));
}

function setupExportEvents() {
    document.getElementById("bulkExportBtn")?.addEventListener("click", executeBulkExport);
    document.getElementById("bulkExportAssignment")?.addEventListener("change", updateBulkExportOptions);
    document.getElementById("bulkExportSourceType")?.addEventListener("change", toggleBulkExportSource);
    document.getElementById("bulkSelectAllClasses")?.addEventListener("click", () => {
        document.querySelectorAll(".bulk-class-checkbox").forEach(cb => { cb.checked = true; });
    });
    document.getElementById("bulkDeselectAllClasses")?.addEventListener("click", () => {
        document.querySelectorAll(".bulk-class-checkbox").forEach(cb => { cb.checked = false; });
    });
}

function toggleBulkExportSource() {
    const sourceType = document.getElementById("bulkExportSourceType")?.value || "classes";
    const classesWrapper = document.getElementById("bulkExportClassesWrapper");
    const groupWrapper = document.getElementById("bulkExportGroupWrapper");

    if (sourceType === "group") {
        classesWrapper?.classList.add("hidden");
        groupWrapper?.classList.remove("hidden");
    } else {
        classesWrapper?.classList.remove("hidden");
        groupWrapper?.classList.add("hidden");
    }
}

function renderEvaluationSelectors() {
    const assignmentSelect = document.getElementById("evaluationAssignment");
    const classSelect = document.getElementById("evaluationClass");
    if (!assignmentSelect || !classSelect) return;

    const sortedAssignments = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    assignmentSelect.innerHTML = `<option value="">Kies een opdracht...</option>` + 
        sortedAssignments.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)} ${a.category ? `(${escapeHtml(a.category)})` : ''}</option>`).join("");

    const sortedClasses = [...state.classes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const sortedGroups = [...state.class_groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    let classOptionsHtml = `<option value="">Kies een klas of groep...</option>`;

    if (sortedGroups.length) {
        classOptionsHtml += `<optgroup label="Klasgroepen">`;
        classOptionsHtml += sortedGroups.map(g => {
            const classNames = (g.class_ids || [])
                .map(cid => state.classes.find(c => c.id === cid)?.name)
                .filter(Boolean)
                .join(", ");
            return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}${classNames ? ` (${escapeHtml(classNames)})` : ""}</option>`;
        }).join("");
        classOptionsHtml += `</optgroup>`;
    }

    if (sortedClasses.length) {
        classOptionsHtml += sortedGroups.length ? `<optgroup label="Klassen">` : "";
        classOptionsHtml += sortedClasses.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} ${c.category ? `(${escapeHtml(c.category)})` : ''}</option>`).join("");
        classOptionsHtml += sortedGroups.length ? `</optgroup>` : "";
    }

    classSelect.innerHTML = classOptionsHtml;

    if (selectedAssignmentId) assignmentSelect.value = selectedAssignmentId;
    if (selectedClassId) classSelect.value = selectedClassId;
    
    renderBulkExportSelectors();
}

function renderBulkExportSelectors() {
    const assignSelect = document.getElementById("bulkExportAssignment");
    const catSelect = document.getElementById("bulkExportCategory");
    const classContainer = document.getElementById("bulkExportClassesList");
    const groupSelect = document.getElementById("bulkExportGroup");

    if (!assignSelect || !catSelect || !classContainer) return;

    const prevAssign = assignSelect.value;
    const prevCat = catSelect.value;
    const prevGroup = groupSelect?.value || "";
    const prevCheckedIds = Array.from(document.querySelectorAll(".bulk-class-checkbox")).map(cb => ({ id: cb.value, checked: cb.checked }));

    const sortedAssignments = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    assignSelect.innerHTML = `<option value="">Kies een opdracht...</option>` +
        sortedAssignments.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)} ${a.category ? `(${escapeHtml(a.category)})` : ''}</option>`).join("");
    if (prevAssign && sortedAssignments.some(a => a.id === prevAssign)) assignSelect.value = prevAssign;

    const categories = [...new Set(state.assignments.map(a => a.category).filter(Boolean))];
    catSelect.innerHTML = `<option value="">Alle categorieën</option>` +
        categories.map(cat => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
    if (prevCat && categories.includes(prevCat)) catSelect.value = prevCat;

    const sortedClasses = [...state.classes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    classContainer.innerHTML = sortedClasses.map(c => {
        const prev = prevCheckedIds.find(item => item.id === c.id);
        const isChecked = prev ? prev.checked : true;
        return `
            <label class="bulk-class-label">
                <input type="checkbox" class="bulk-class-checkbox" value="${escapeHtml(c.id)}" ${isChecked ? "checked" : ""}> 
                <span>${escapeHtml(c.name)}</span> ${c.category ? `<span class="muted" style="font-size:11px;">(${escapeHtml(c.category)})</span>` : ''}
            </label>
        `;
    }).join("");

    if (groupSelect) {
        const sortedGroups = [...state.class_groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        groupSelect.innerHTML = `<option value="">Kies een klasgroep...</option>` +
            sortedGroups.map(g => {
                const classNames = (g.class_ids || [])
                    .map(cid => state.classes.find(c => c.id === cid)?.name)
                    .filter(Boolean)
                    .join(" + ");
                return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}${classNames ? ` (${escapeHtml(classNames)})` : ""}</option>`;
            }).join("");
        if (prevGroup && sortedGroups.some(g => g.id === prevGroup)) groupSelect.value = prevGroup;
    }

    toggleBulkExportSource();
}

function updateBulkExportOptions() {}

function executeBulkExport() {
    const assignmentId = document.getElementById("bulkExportAssignment")?.value;
    const exportMode = document.getElementById("bulkExportMode")?.value || "single";
    const sourceType = document.getElementById("bulkExportSourceType")?.value || "classes";

    if (!assignmentId) {
        showToast("Selecteer ten minste een opdracht.");
        return;
    }

    const assignment = state.assignments.find(a => a.id === assignmentId);
    if (!assignment) return;

    let orderedClassIds = [];
    let targetStudents = [];

    if (sourceType === "group") {
        const groupId = document.getElementById("bulkExportGroup")?.value;
        if (!groupId) {
            showToast("Selecteer een klasgroep.");
            return;
        }
        const group = state.class_groups.find(g => g.id === groupId);
        orderedClassIds = getOrderedClassIdsForSelection(groupId);
        if (!orderedClassIds.length) {
            showToast("Deze klasgroep bevat geen gekoppelde klassen.");
            return;
        }
        targetStudents = getStudentsForSelection(groupId);
        if (!targetStudents.length) {
            showToast("Geen leerlingen gevonden in deze klasgroep.");
            return;
        }

        if (exportMode === "class_files") {
            let countFiles = 0;
            orderedClassIds.forEach(classId => {
                const cls = state.classes.find(c => c.id === classId);
                const classStudents = state.students.filter(s => s.class_id === classId).sort(compareByLastName);
                let classDoc = null;
                let evaluatedInClass = 0;

                classStudents.forEach(student => {
                    const evaluation = getLatestEvaluation(student.id, assignmentId);
                    if (!evaluation) return;
                    evaluatedInClass++;
                    if (!classDoc) {
                        classDoc = buildStudentPdf(evaluation);
                    } else {
                        classDoc.addPage();
                        buildStudentPdf(evaluation, classDoc);
                    }
                });

                if (classDoc && evaluatedInClass > 0) {
                    classDoc.save(`Klas ${cls?.name || "Onbekend"} - ${assignment.title}.pdf`);
                    countFiles++;
                }
            });

            if (countFiles === 0) {
                showToast("Geen ingevulde evaluaties gevonden in deze klasgroep.");
            } else {
                showToast(`${countFiles} klas-bestand(en) gedownload (${group?.name || "Klasgroep"}).`);
            }
            return;
        }
    } else {
        orderedClassIds = Array.from(document.querySelectorAll(".bulk-class-checkbox:checked")).map(cb => cb.value);
        if (!orderedClassIds.length) {
            showToast("Selecteer ten minste één klas.");
            return;
        }

        if (exportMode === "class_files") {
            let countFiles = 0;
            orderedClassIds.forEach(classId => {
                const cls = state.classes.find(c => c.id === classId);
                const classStudents = state.students.filter(s => s.class_id === classId).sort(compareByLastName);
                let classDoc = null;
                let evaluatedInClass = 0;

                classStudents.forEach(student => {
                    const evaluation = getLatestEvaluation(student.id, assignmentId);
                    if (!evaluation) return;
                    evaluatedInClass++;
                    if (!classDoc) {
                        classDoc = buildStudentPdf(evaluation);
                    } else {
                        classDoc.addPage();
                        buildStudentPdf(evaluation, classDoc);
                    }
                });

                if (classDoc && evaluatedInClass > 0) {
                    classDoc.save(`Klas ${cls?.name || "Onbekend"} - ${assignment.title}.pdf`);
                    countFiles++;
                }
            });

            if (countFiles === 0) {
                showToast("Geen ingevulde evaluaties gevonden in de geselecteerde klassen.");
            } else {
                showToast(`${countFiles} klas-bestand(en) gedownload.`);
            }
            return;
        }

        targetStudents = state.students.filter(s => orderedClassIds.includes(s.class_id)).sort(compareByLastName);
        if (!targetStudents.length) {
            showToast("Geen leerlingen gevonden in de geselecteerde klassen.");
            return;
        }
    }

    let masterDoc = null;
    let exportedCount = 0;

    targetStudents.forEach(student => {
        const evaluation = getLatestEvaluation(student.id, assignmentId);
        if (!evaluation) return;

        exportedCount++;
        if (exportMode === "single") {
            if (!masterDoc) {
                masterDoc = buildStudentPdf(evaluation);
            } else {
                masterDoc.addPage();
                buildStudentPdf(evaluation, masterDoc);
            }
        } else {
            const doc = buildStudentPdf(evaluation);
            if (doc) {
                doc.save(`${student.name} - ${assignment.title}.pdf`);
            }
        }
    });

    if (exportedCount === 0) {
        showToast("Geen ingevulde evaluaties gevonden voor deze selectie.");
        return;
    }

    if (exportMode === "single" && masterDoc) {
        const groupObj = sourceType === "group" ? state.class_groups.find(g => g.id === document.getElementById("bulkExportGroup")?.value) : null;
        const suffix = groupObj ? ` - ${groupObj.name}` : "";
        masterDoc.save(`Export${suffix} - ${assignment.title}.pdf`);
    }

    showToast(`Bulk export voltooid (${exportedCount} bestand(en)).`);
}

function navigateStudent(direction) {
    const listContainer = document.getElementById("studentList");
    if (!listContainer) return;
    
    const studentButtons = Array.from(listContainer.querySelectorAll(".student-item"));
    if (!studentButtons.length) return;

    const currentIndex = studentButtons.findIndex(btn => btn.dataset.studentId === selectedStudentId);
    let targetIndex = currentIndex + direction;

    if (targetIndex >= 0 && targetIndex < studentButtons.length) {
        studentButtons[targetIndex].click();
    }
}

function updateClassProgressAndNavigation() {
    const progressBox = document.getElementById("classProgressContainer");
    const progressLabel = document.getElementById("classProgressLabel");
    const progressText = document.getElementById("classProgressText");
    const progressBarFill = document.getElementById("classProgressBarFill");
    const prevBtn = document.getElementById("prevStudentBtn");
    const nextBtn = document.getElementById("nextStudentBtn");

    if (!progressBox) return;

    if (!selectedClassId) {
        progressBox.classList.add("hidden");
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        return;
    }

    const activeStudents = getStudentsForSelection(selectedClassId);
    const totalStudents = activeStudents.length;

    if (totalStudents === 0 || !selectedAssignmentId) {
        progressBox.classList.add("hidden");
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        return;
    }

    progressBox.classList.remove("hidden");
    if (progressLabel) {
        progressLabel.textContent = isGroupSelection(selectedClassId) ? "Voortgang groep" : "Voortgang klas";
    }
    const evaluatedCount = activeStudents.filter(s => hasEvaluation(s.id, selectedAssignmentId)).length;
    const percentage = Math.round((evaluatedCount / totalStudents) * 100);

    progressText.textContent = `${evaluatedCount} van ${totalStudents} geëvalueerd (${percentage}%)`;
    progressBarFill.style.width = `${percentage}%`;

    const listContainer = document.getElementById("studentList");
    if (listContainer && selectedStudentId) {
        const studentButtons = Array.from(listContainer.querySelectorAll(".student-item"));
        const currentIndex = studentButtons.findIndex(btn => btn.dataset.studentId === selectedStudentId);
        
        if (prevBtn) prevBtn.disabled = currentIndex <= 0;
        if (nextBtn) nextBtn.disabled = currentIndex < 0 || currentIndex >= studentButtons.length - 1;
    } else {
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
    }
}

function selectStudentForEvaluation(studentId, skipConfirm = false) {
    if (!skipConfirm && studentId !== selectedStudentId) {
        if (!confirmDiscardUnsavedEvaluation()) return;
    }

    selectedStudentId = studentId;
    const student = state.students.find(s => s.id === selectedStudentId);
    if (student && student.class_id && !isGroupSelection(selectedClassId)) {
        selectedClassId = student.class_id;
        const classSelect = document.getElementById("evaluationClass");
        if (classSelect) classSelect.value = selectedClassId;
    }
    currentEvaluationId = null;
    isRetake = false;
    setEvaluationDirty(false);
    
    const latest = getLatestEvaluation(selectedStudentId, selectedAssignmentId);
    if (latest && latest.timer_seconds !== undefined) {
        timerSeconds = latest.timer_seconds;
    } else {
        resetTimer();
    }
    updateTimerDisplay();

    renderEvaluationStudents();
    renderEvaluationForm();
}

function renderEvaluationStudents() {
    const container = document.getElementById("studentList");
    if (!container) return;

    const search = document.getElementById("studentSearch")?.value.trim().toLowerCase() || "";
    if (!search && !selectedClassId) {
        container.innerHTML = `<div class="empty-state small">Kies een klas of zoek op naam.</div>`;
        updateClassProgressAndNavigation();
        return;
    }

    const isGroup = isGroupSelection(selectedClassId);
    let students;

    if (search) {
        students = state.students.filter(s => s.name.toLowerCase().includes(search)).sort(compareByLastName);
    } else {
        students = getStudentsForSelection(selectedClassId);
    }

    if (filterUnevaluated && selectedAssignmentId) {
        students = students.filter(s => !hasEvaluation(s.id, selectedAssignmentId));
    }

    if (!students.length) {
        container.innerHTML = `<div class="empty-state small">Geen leerlingen gevonden.</div>`;
        updateClassProgressAndNavigation();
        return;
    }

    container.innerHTML = students.map(student => {
        const evaluated = selectedAssignmentId && hasEvaluation(student.id, selectedAssignmentId);
        const active = student.id === selectedStudentId;
        const retakeCount = getEvaluationHistory(student.id, selectedAssignmentId).filter(e => e.attempt_number > 1).length;
        const cls = (search || isGroup) ? state.classes.find(c => c.id === student.class_id) : null;
        const classLabel = cls ? `<span class="muted" style="font-size: 10px; margin-left: 5px;">(${escapeHtml(cls.name)})</span>` : "";

        return `
            <button class="student-item ${active ? "active" : ""}" data-student-id="${escapeHtml(student.id)}">
                <span class="student-name">${escapeHtml(student.name)} ${classLabel}</span>
                ${evaluated ? `<span class="student-check">✓</span>` : ""}
                ${retakeCount ? `<span class="student-retake">${retakeCount}x herk.</span>` : ""}
            </button>
        `;
    }).join("");

    container.querySelectorAll(".student-item").forEach(btn => {
        btn.addEventListener("click", () => {
            selectStudentForEvaluation(btn.dataset.studentId, false);
        });
    });

    updateClassProgressAndNavigation();
}

function renderEvaluationForm() {
    const container = document.getElementById("evaluationFormContainer");
    const studentName = document.getElementById("selectedStudentName");
    const meta = document.getElementById("evaluationMeta");
    const totalScoreEl = document.getElementById("totalScore");

    if (!container) return;

    const student = state.students.find(s => s.id === selectedStudentId);
    const assignment = state.assignments.find(a => a.id === selectedAssignmentId);

    if (!student || !assignment) {
        if (studentName) studentName.textContent = "Geen leerling geselecteerd";
        if (meta) meta.textContent = "Kies een opdracht, klas en leerling.";
        if (totalScoreEl) totalScoreEl.textContent = "—";
        container.innerHTML = `<div class="empty-state"><div class="empty-icon">✓</div><h3>Start een evaluatie</h3><p>Kies links een opdracht, klas en leerling.</p></div>`;
        setEvaluationDirty(false);
        renderHistory();
        updateClassProgressAndNavigation();
        return;
    }

    if (studentName) studentName.textContent = student.name;
    const cls = state.classes.find(c => c.id === student.class_id);
    if (meta) meta.textContent = `${assignment.title} ${assignment.category ? `[${assignment.category}]` : ''} · ${cls ? cls.name : ""}`;

    let evaluation = currentEvaluationId ? state.evaluations.find(e => e.id === currentEvaluationId) : null;
    if (!evaluation && !isRetake) {
        evaluation = getLatestEvaluation(selectedStudentId, selectedAssignmentId);
        if (evaluation) {
            currentEvaluationId = evaluation.id;
            if (evaluation.timer_seconds !== undefined) {
                timerSeconds = evaluation.timer_seconds;
                updateTimerDisplay();
            }
        }
    }

    renderForm(assignment, evaluation);
    renderHistory();
    updateClassProgressAndNavigation();
}

function getScoreBadgeHtml(scoreObj) {
    if (!scoreObj || scoreObj.max === 0) {
        return `<span class="no-score">—</span>`;
    }
    
    const percentage = (scoreObj.total / scoreObj.max) * 100;
    let colorClass = "score-low";
    
    if (percentage >= 61) {
        colorClass = "score-high";
    } else if (percentage >= 50) {
        colorClass = "score-medium";
    }

    return `<span class="score-tag ${colorClass}">${scoreObj.total} / ${scoreObj.max}</span>`;
}

function applyLevelCardColors(container) {
    if (!container) return;
    container.querySelectorAll(".level-card").forEach(card => {
        const input = card.querySelector("input");
        const scoreEl = card.querySelector(".level-score");
        const explEl = card.querySelector(".level-explanation");
        const color = input?.dataset.color || "";

        if (card.classList.contains("selected") && color) {
            const textColor = getContrastTextColor(color) || "#171821";
            card.style.backgroundColor = color;
            card.style.borderColor = color.toLowerCase() === "#ffffff" ? "var(--accent)" : color;
            if (scoreEl) scoreEl.style.color = textColor;
            if (explEl) explEl.style.color = textColor;
        } else {
            card.style.backgroundColor = "";
            card.style.borderColor = "";
            if (scoreEl) scoreEl.style.color = "";
            if (explEl) explEl.style.color = "";
        }
    });
}

function renderForm(assignment, evaluation) {
    const container = document.getElementById("evaluationFormContainer");
    if (!container || !assignment) return;

    const selectedScores = evaluation?.scores || {};
    const excludedParams = evaluation?.excluded_parameters || [];
    const penaltyPoints = evaluation?.penalty_points ?? 0;
    const selectedComments = evaluation?.comments || [];

    let html = "";

    (assignment.parameters || []).forEach((parameter, index) => {
        const selected = selectedScores[parameter.id];
        const isExcluded = excludedParams.includes(parameter.id);
        const matchedLevel = selected ? (parameter.levels || []).find(l => l.id === selected.level_id) : null;
        const activeExplanation = selected
            ? (selected.explanation !== undefined ? selected.explanation : (matchedLevel?.explanation || ""))
            : "";

        html += `
            <div class="parameter ${isExcluded ? 'parameter-excluded' : ''}" data-parameter-id="${escapeHtml(parameter.id)}">
                <div class="parameter-header">
                    <div>
                        <span class="parameter-number">CRITERIUM ${String(index + 1).padStart(2, "0")}</span>
                        <h3 class="parameter-title">${escapeHtml(parameter.title)}</h3>
                    </div>
                    <div style="display: flex; align-items: center; gap: 15px;">
                        <label class="exclude-checkbox-label" style="display: flex; align-items: center; gap: 5px; font-size: 11px; cursor: pointer;">
                            <input type="checkbox" class="exclude-param-checkbox" data-parameter-id="${escapeHtml(parameter.id)}" ${isExcluded ? "checked" : ""}> Niet beoordelen
                        </label>
                        <div class="parameter-score" data-score-for="${escapeHtml(parameter.id)}">
                            ${isExcluded ? "Niet meegeteld" : (selected ? `Score: ${escapeHtml(String(selected.score))}` : "Niet beoordeeld")}
                        </div>
                    </div>
                </div>
                <div class="levels" style="${isExcluded ? 'opacity: 0.4; pointer-events: none;' : ''}">
                    ${parameter.levels && parameter.levels.length ? parameter.levels.map(level => {
                        const isSelected = selected && selected.level_id === level.id;
                        const levelColor = level.color || "";
                        const dotHtml = levelColor ? `<span class="level-color-dot" style="background-color: ${escapeHtml(levelColor)};"></span>` : "";
                        return `
                            <label class="level-card ${isSelected ? "selected" : ""}">
                                <input type="radio" name="parameter-${escapeHtml(parameter.id)}" value="${escapeHtml(level.id)}" data-parameter="${escapeHtml(parameter.id)}" data-score="${escapeHtml(String(level.score))}" data-color="${escapeHtml(levelColor)}" data-default-explanation="${escapeHtml(level.explanation || "")}" ${isSelected ? "checked" : ""} ${isExcluded ? "disabled" : ""}>
                                <div class="level-score">
                                    <span>${escapeHtml(String(level.score))}</span>
                                    ${dotHtml}
                                </div>
                                <div class="level-explanation">${escapeHtml(level.explanation)}</div>
                            </label>
                        `;
                    }).join("") : `<div class="empty-state small">Geen niveaus ingesteld.</div>`}
                </div>
                <div class="parameter-explanation-edit ${(!selected || isExcluded) ? "hidden" : ""}" data-explanation-edit-for="${escapeHtml(parameter.id)}">
                    <label>Toelichting bij deze score op de PDF (aanpasbaar voor deze leerling)</label>
                    <textarea class="parameter-explanation-textarea" data-explanation-input-for="${escapeHtml(parameter.id)}" placeholder="Toelichting voor deze leerling...">${escapeHtml(activeExplanation)}</textarea>
                </div>
            </div>
        `;
    });

    html += `
        <div class="penalty-section" style="margin-top: 25px; padding: 15px; background: var(--surface-soft); border-radius: 12px; display: flex; align-items: center; justify-content: space-between;">
            <div>
                <strong>Minpunten / Strafpunten</strong>
                <div class="muted" style="font-size: 11px;">Trek punten af van de totale eindscore</div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <span>-</span>
                <input type="number" id="penaltyInput" value="${penaltyPoints}" min="0" step="0.5" style="width: 80px; text-align: center; font-weight: 800;">
                <span>pt(en)</span>
            </div>
        </div>

        <div class="comment-section">
            <div class="parameter-header">
                <div>
                    <span class="section-label">FEEDBACK</span>
                    <h3 class="parameter-title">Snelcommentaren</h3>
                </div>
            </div>
            <div class="comment-buttons">
                ${assignment.comments?.length ? assignment.comments.map((comment, index) => {
                    const active = selectedComments.includes(comment);
                    return `<button type="button" class="comment-chip ${active ? "active" : ""}" data-comment-index="${index}">${escapeHtml(comment)}</button>`;
                }).join("") : `<span class="muted">Geen standaardcommentaren ingesteld.</span>`}
            </div>
            <label class="feedback-label">Feedback</label>
            <textarea id="feedbackText" placeholder="Schrijf hier je feedback...">${escapeHtml(evaluation?.feedback || "")}</textarea>
        </div>
    `;

    container.innerHTML = html;
    applyLevelCardColors(container);

    container.querySelectorAll(".exclude-param-checkbox").forEach(checkbox => {
        checkbox.addEventListener("change", (e) => {
            const paramId = e.target.dataset.parameterId;
            const paramBlock = container.querySelector(`[data-parameter-id="${paramId}"]`);
            const levelsContainer = paramBlock.querySelector(".levels");
            const scoreLabel = paramBlock.querySelector(`[data-score-for="${paramId}"]`);
            const editBox = paramBlock.querySelector(`[data-explanation-edit-for="${paramId}"]`);
            const editTextarea = paramBlock.querySelector(`[data-explanation-input-for="${paramId}"]`);

            if (e.target.checked) {
                paramBlock.classList.add("parameter-excluded");
                levelsContainer.style.opacity = "0.4";
                levelsContainer.style.pointerEvents = "none";
                scoreLabel.textContent = "Niet meegeteld";
                if (editBox) editBox.classList.add("hidden");
                if (editTextarea) editTextarea.value = "";
                levelsContainer.querySelectorAll("input[type=radio]").forEach(r => {
                    r.checked = false;
                    r.disabled = true;
                    r.closest(".level-card").classList.remove("selected");
                });
            } else {
                paramBlock.classList.remove("parameter-excluded");
                levelsContainer.style.opacity = "1";
                levelsContainer.style.pointerEvents = "auto";
                scoreLabel.textContent = "Niet beoordeeld";
                levelsContainer.querySelectorAll("input[type=radio]").forEach(r => r.disabled = false);
            }
            applyLevelCardColors(container);
            updateTotalScore();
            setEvaluationDirty(true);
        });
    });

    container.querySelectorAll(".level-card input").forEach(input => {
        input.addEventListener("change", () => {
            container.querySelectorAll(`[name="${input.name}"]`).forEach(other => {
                other.closest(".level-card")?.classList.remove("selected");
            });
            input.closest(".level-card")?.classList.add("selected");
            applyLevelCardColors(container);

            const paramId = input.dataset.parameter;
            const scoreElement = document.querySelector(`[data-score-for="${paramId}"]`);
            if (scoreElement) scoreElement.textContent = `Score: ${input.dataset.score}`;

            const editBox = container.querySelector(`[data-explanation-edit-for="${paramId}"]`);
            const editTextarea = container.querySelector(`[data-explanation-input-for="${paramId}"]`);
            if (editBox && editTextarea) {
                editBox.classList.remove("hidden");
                editTextarea.value = input.dataset.defaultExplanation || "";
            }

            updateTotalScore();
            setEvaluationDirty(true);
        });
    });

    container.querySelectorAll(".parameter-explanation-textarea").forEach(textarea => {
        textarea.addEventListener("input", () => {
            setEvaluationDirty(true);
        });
    });

    document.getElementById("penaltyInput")?.addEventListener("input", () => {
        updateTotalScore();
        setEvaluationDirty(true);
    });

    document.getElementById("feedbackText")?.addEventListener("input", () => {
        setEvaluationDirty(true);
    });

    container.querySelectorAll(".comment-chip").forEach(button => {
        button.addEventListener("click", () => {
            button.classList.toggle("active");
            setEvaluationDirty(true);
            const textarea = document.getElementById("feedbackText");
            if (!textarea) return;

            const commentText = assignment.comments[Number(button.dataset.commentIndex)];
            const cursorPosition = textarea.selectionStart;
            const currentText = textarea.value;

            if (button.classList.contains("active")) {
                const textToInsert = (currentText && !currentText.endsWith(" ") && !currentText.endsWith("\n") ? " " : "") + commentText;
                textarea.value = currentText.slice(0, cursorPosition) + textToInsert + currentText.slice(cursorPosition);
                textarea.focus();
                textarea.setSelectionRange(cursorPosition + textToInsert.length, cursorPosition + textToInsert.length);
            }
        });
    });

    updateTotalScore();
}

function calculateScoreFromData(scores, excludedParams, penalty, assignment) {
    let achieved = 0;
    let max = 0;
    let evaluatedCount = 0;

    (assignment.parameters || []).forEach(parameter => {
        const levels = parameter.levels || [];
        const isExcluded = excludedParams.includes(parameter.id);

        if (!isExcluded && levels.length) {
            max += Math.max(...levels.map(l => Number(l.score)));
        }

        if (!isExcluded && scores && scores[parameter.id]) {
            achieved += Number(scores[parameter.id].score) || 0;
            evaluatedCount++;
        }
    });

    achieved = Math.max(0, achieved - penalty);
    if (!evaluatedCount && max === 0) return null;
    return { total: achieved, max: max };
}

function updateTotalScore() {
    const assignment = state.assignments.find(a => a.id === selectedAssignmentId);
    const totalEl = document.getElementById("totalScore");
    if (!assignment || !totalEl) return;

    let scores = {};
    let excludedParams = [];

    (assignment.parameters || []).forEach(parameter => {
        const checkbox = document.querySelector(`.exclude-param-checkbox[data-parameter-id="${parameter.id}"]`);
        if (checkbox && checkbox.checked) {
            excludedParams.push(parameter.id);
        } else {
            const input = document.querySelector(`input[name="parameter-${parameter.id}"]:checked`);
            if (input) {
                scores[parameter.id] = { score: Number(input.dataset.score) };
            }
        }
    });

    const penalty = Number(document.getElementById("penaltyInput")?.value) || 0;
    const res = calculateScoreFromData(scores, excludedParams, penalty, assignment);

    if (res === null) {
        totalEl.innerHTML = "—";
    } else {
        totalEl.innerHTML = getScoreBadgeHtml(res);
    }
}

function collectFormData() {
    const assignment = state.assignments.find(a => a.id === selectedAssignmentId);
    const scores = {};
    const excluded_parameters = [];

    if (assignment) {
        (assignment.parameters || []).forEach(parameter => {
            const checkbox = document.querySelector(`.exclude-param-checkbox[data-parameter-id="${parameter.id}"]`);
            if (checkbox && checkbox.checked) {
                excluded_parameters.push(parameter.id);
            } else {
                const input = document.querySelector(`input[name="parameter-${parameter.id}"]:checked`);
                if (input) {
                    const level = parameter.levels.find(item => item.id === input.value);
                    const customExplEl = document.querySelector(`[data-explanation-input-for="${parameter.id}"]`);
                    const finalExplanation = customExplEl ? customExplEl.value.trim() : (level?.explanation || "");
                    if (level) {
                        scores[parameter.id] = {
                            level_id: level.id,
                            score: Number(level.score),
                            level_title: level.title || "",
                            explanation: finalExplanation,
                            color: level.color || ""
                        };
                    }
                }
            }
        });
    }

    const comments = Array.from(document.querySelectorAll(".comment-chip.active")).map(
        button => assignment.comments[Number(button.dataset.commentIndex)]
    );
    const feedback = document.getElementById("feedbackText")?.value.trim() || "";
    const penalty_points = Number(document.getElementById("penaltyInput")?.value) || 0;

    return { scores, excluded_parameters, comments, feedback, penalty_points };
}

async function saveEvaluation(advanceToNext = false) {
    if (!selectedAssignmentId || !selectedStudentId) {
        showToast("Selecteer eerst een opdracht en een leerling.");
        return;
    }

    const currentStudentIdBeforeSave = selectedStudentId;
    const listContainer = document.getElementById("studentList");
    const currentButtons = listContainer ? Array.from(listContainer.querySelectorAll(".student-item")) : [];
    const currentIndex = currentButtons.findIndex(btn => btn.dataset.studentId === currentStudentIdBeforeSave);
    const nextStudentId = (advanceToNext && currentIndex >= 0 && currentIndex < currentButtons.length - 1)
        ? currentButtons[currentIndex + 1].dataset.studentId
        : null;

    const studentObj = state.students.find(s => s.id === selectedStudentId);
    const data = collectFormData();
    const previous = getEvaluationHistory(selectedStudentId, selectedAssignmentId);
    const latestExisting = getLatestEvaluation(selectedStudentId, selectedAssignmentId);
    const nextAttempt = previous.length ? Math.max(...previous.map(item => item.attempt_number || 1)) + 1 : 1;

    try {
        if (latestExisting && !isRetake) {
            const updated = {
                scores: data.scores,
                excluded_parameters: data.excluded_parameters,
                comments: data.comments,
                feedback: data.feedback,
                penalty_points: data.penalty_points,
                timer_seconds: timerSeconds,
                updated_at: new Date().toISOString()
            };
            await dbUpdate("evaluations", latestExisting.id, updated);
            const index = state.evaluations.findIndex(item => item.id === latestExisting.id);
            if (index >= 0) state.evaluations[index] = { ...state.evaluations[index], ...updated };
            currentEvaluationId = latestExisting.id;
        } else {
            const newEvaluation = {
                id: createId("evaluation_"),
                assignment_id: selectedAssignmentId,
                student_id: selectedStudentId,
                class_id: studentObj?.class_id || selectedClassId,
                scores: data.scores,
                excluded_parameters: data.excluded_parameters,
                comments: data.comments,
                feedback: data.feedback,
                penalty_points: data.penalty_points,
                timer_seconds: timerSeconds,
                attempt_number: isRetake ? nextAttempt : 1,
                evaluation_date: new Date().toISOString(),
                created_at: new Date().toISOString()
            };
            const result = await dbInsert("evaluations", newEvaluation);
            state.evaluations.push(result);
            currentEvaluationId = result.id;
        }

        isRetake = false;
        setEvaluationDirty(false);
        renderEvaluationStudents();

        if (advanceToNext) {
            if (nextStudentId) {
                selectStudentForEvaluation(nextStudentId, true);
                showToast("Evaluatie opgeslagen. Volgende leerling geopend.");
                return;
            }
            renderEvaluationForm();
            showToast("Evaluatie opgeslagen. Dit was de laatste leerling in de lijst.");
        } else {
            renderEvaluationForm();
            showToast("Evaluatie opgeslagen.");
        }
    } catch (error) {
        console.error("Firebase fout:", error);
        showToast("Opslaan mislukt.");
    }
}

function startRetake() {
    if (!selectedStudentId || !selectedAssignmentId) {
        showToast("Selecteer eerst een leerling.");
        return;
    }
    if (!confirmDiscardUnsavedEvaluation()) return;
    isRetake = true;
    currentEvaluationId = null;
    setEvaluationDirty(false);
    resetTimer();
    renderEvaluationForm();
    showToast("Nieuwe herkansing gestart.");
}

function getEvaluationHistory(studentId, assignmentId) {
    return state.evaluations
        .filter(e => e.student_id === studentId && e.assignment_id === assignmentId)
        .sort((a, b) => new Date(b.created_at || b.evaluation_date) - new Date(a.created_at || a.evaluation_date));
}

function getCategoryEvaluationHistory(studentId, assignmentId) {
    const currentAssignment = state.assignments.find(a => a.id === assignmentId);
    const category = currentAssignment?.category;

    return state.evaluations.filter(e => {
        if (e.student_id !== studentId) return false;
        if (!category) return e.assignment_id === assignmentId;
        const assignment = state.assignments.find(a => a.id === e.assignment_id);
        return assignment && assignment.category === category;
    }).sort((a, b) => new Date(b.created_at || b.evaluation_date) - new Date(a.created_at || a.evaluation_date));
}

function getLatestEvaluation(studentId, assignmentId) {
    return getEvaluationHistory(studentId, assignmentId)[0] || null;
}

function hasEvaluation(studentId, assignmentId) {
    return Boolean(getLatestEvaluation(studentId, assignmentId));
}

function calculateEvaluationScore(evaluation, assignment) {
    if (!evaluation || !assignment) return null;
    return calculateScoreFromData(evaluation.scores, evaluation.excluded_parameters || [], evaluation.penalty_points || 0, assignment);
}

function renderHistory() {
    const container = document.getElementById("evaluationHistory");
    if (!container) return;

    if (!selectedStudentId || !selectedAssignmentId) {
        container.innerHTML = `<div class="empty-state small">Selecteer een leerling.</div>`;
        return;
    }

    const history = getCategoryEvaluationHistory(selectedStudentId, selectedAssignmentId);

    if (!history.length) {
        container.innerHTML = `<div class="empty-state small">Nog geen eerdere evaluaties in deze categorie.</div>`;
        return;
    }

    container.innerHTML = history.map(evaluation => {
        const assignment = state.assignments.find(a => a.id === evaluation.assignment_id);
        const score = calculateEvaluationScore(evaluation, assignment);
        const date = formatDate(evaluation.evaluation_date || evaluation.created_at);
        const feedbackPreview = evaluation.feedback ? `<div style="font-size: 11px; color: var(--muted); margin-top: 4px; white-space: pre-wrap;"><strong>Feedback:</strong> ${escapeHtml(evaluation.feedback)}</div>` : "";
        return `
            <div class="history-item" style="flex-direction: column; align-items: stretch; gap: 8px;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div class="history-date">
                        <strong>${assignment ? escapeHtml(assignment.title) : 'Opdracht'}</strong> - <span>${date}</span>
                        <div class="history-attempt">${evaluation.attempt_number > 1 ? `Herkansing ${evaluation.attempt_number}` : "Eerste evaluatie"} ${evaluation.penalty_points ? `(Strafpunten: -${evaluation.penalty_points})` : ""}</div>
                    </div>
                    <div class="history-score">${score === null ? "—" : `${score.total} /${score.max}`}</div>
                    <div class="history-actions">
                        ${evaluation.assignment_id === selectedAssignmentId ? `<button data-history-edit="${escapeHtml(evaluation.id)}">Bewerken</button>` : ''}
                        <button data-history-delete="${escapeHtml(evaluation.id)}">Verwijderen</button>
                    </div>
                </div>
                ${feedbackPreview}
            </div>
        `;
    }).join("");

    container.querySelectorAll("[data-history-edit]").forEach(button => {
        button.addEventListener("click", () => {
            if (!confirmDiscardUnsavedEvaluation()) return;
            currentEvaluationId = button.dataset.historyEdit;
            isRetake = false;
            setEvaluationDirty(false);
            const evalObj = state.evaluations.find(e => e.id === currentEvaluationId);
            if (evalObj && evalObj.timer_seconds !== undefined) {
                timerSeconds = evalObj.timer_seconds;
                updateTimerDisplay();
            }
            renderEvaluationForm();
        });
    });

    container.querySelectorAll("[data-history-delete]").forEach(button => {
        button.addEventListener("click", async () => {
            if (!confirm("Deze evaluatie definitief verwijderen?")) return;
            try {
                await dbDelete("evaluations", button.dataset.historyDelete);
                state.evaluations = state.evaluations.filter(item => item.id !== button.dataset.historyDelete);
                if (currentEvaluationId === button.dataset.historyDelete) {
                    currentEvaluationId = null;
                    setEvaluationDirty(false);
                }
                renderEvaluationStudents();
                renderEvaluationForm();
                showToast("Evaluatie verwijderd.");
            } catch (error) {
                showToast("Verwijderen mislukt.");
            }
        });
    });
}

function updateTimerDisplay() {
    const timer = document.getElementById("timerDisplay");
    const toggleBtn = document.getElementById("timerToggle");
    if (!timer) return;
    
    const minutes = Math.floor(timerSeconds / 60);
    const seconds = timerSeconds % 60;
    timer.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

    if (toggleBtn) {
        toggleBtn.textContent = timerRunning ? "⏸" : "▶";
    }
}

function toggleTimer() {
    if (timerRunning) {
        pauseTimer();
    } else {
        startTimer();
    }
}

function startTimer() {
    if (timerRunning) return;
    timerRunning = true;
    updateTimerDisplay();
    
    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
        timerSeconds++;
        updateTimerDisplay();
    }, 1000);
}

function pauseTimer() {
    timerRunning = false;
    clearInterval(timerInterval);
    updateTimerDisplay();
}

function resetTimer() {
    pauseTimer();
    timerSeconds = 0;
    updateTimerDisplay();
}

function setupAssignmentEvents() {
    document.getElementById("newAssignment")?.addEventListener("click", createNewAssignment);
    document.getElementById("addComment")?.addEventListener("click", addCommentField);
    document.getElementById("addParameter")?.addEventListener("click", addParameter);
    document.getElementById("saveAssignment")?.addEventListener("click", saveAssignment);
    document.getElementById("duplicateAssignment")?.addEventListener("click", duplicateAssignment);
    document.getElementById("deleteAssignment")?.addEventListener("click", deleteAssignment);
    document.getElementById("assignmentCategory")?.addEventListener("input", (e) => {
        const assignment = getEditingAssignment();
        if (assignment) assignment.category = e.target.value.trim();
    });
}

function createNewAssignment() {
    const assignment = {
        id: createId("assignment_"),
        title: "Nieuwe opdracht",
        category: "",
        order: state.assignments.length,
        comments: [],
        parameters: [
            {
                id: createId("parameter_"),
                title: "Parameter 1",
                levels: [
                    { id: createId("level_"), score: 4, title: "", explanation: "Uitstekend", color: "" },
                    { id: createId("level_"), score: 3, title: "", explanation: "Goed", color: "" },
                    { id: createId("level_"), score: 2, title: "", explanation: "Onvoldoende", color: "" },
                    { id: createId("level_"), score: 1, title: "", explanation: "Zeer onvoldoende", color: "" }
                ]
            }
        ],
        isNew: true
    };
    state.assignments.push(assignment);
    editingAssignmentId = assignment.id;
    renderAssignments();
    openAssignmentEditor();
}

function openAssignmentEditor() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    document.getElementById("assignmentEditor")?.classList.remove("hidden");
    document.getElementById("assignmentEditorEmpty")?.classList.add("hidden");
    document.getElementById("assignmentTitle").value = assignment.title || "";
    
    let catInput = document.getElementById("assignmentCategory");
    if (!catInput) {
        const titleInput = document.getElementById("assignmentTitle");
        if (titleInput && titleInput.parentNode) {
            const wrapper = document.createElement("div");
            wrapper.style.marginTop = "10px";
            wrapper.innerHTML = `<label style="font-size:11px; display:block; margin-bottom:4px;">Categorie (bijv. Schrijven, Spreken)</label><input type="text" id="assignmentCategory" placeholder="Categorie..." style="width:100%;">`;
            titleInput.parentNode.appendChild(wrapper);
            catInput = document.getElementById("assignmentCategory");
            catInput.addEventListener("input", (e) => {
                const cur = getEditingAssignment();
                if (cur) cur.category = e.target.value.trim();
            });
        }
    }
    if (catInput) catInput.value = assignment.category || "";

    renderCommentsBuilder(assignment);
    renderParametersBuilder(assignment);
}

function renderCommentsBuilder(assignment) {
    const container = document.getElementById("commentsBuilder");
    if (!container) return;
    container.innerHTML = assignment.comments.map((comment, index) => `
        <div class="comment-builder">
            <input type="text" value="${escapeHtml(comment)}" data-comment-index="${index}">
            <button type="button" class="icon-button" data-delete-comment="${index}">×</button>
        </div>
    `).join("");

    container.querySelectorAll("[data-comment-index]").forEach(input => {
        input.addEventListener("input", () => {
            assignment.comments[Number(input.dataset.commentIndex)] = input.value;
        });
    });

    container.querySelectorAll("[data-delete-comment]").forEach(button => {
        button.addEventListener("click", () => {
            assignment.comments.splice(Number(button.dataset.deleteComment), 1);
            renderCommentsBuilder(assignment);
        });
    });
}

function addCommentField() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    assignment.comments.push("");
    renderCommentsBuilder(assignment);
}

function renderColorSwatchesHtml(currentColor) {
    const normalizedCurrent = (currentColor || "").toLowerCase();
    return LEVEL_COLOR_OPTIONS.map(opt => {
        const isActive = opt.value.toLowerCase() === normalizedCurrent;
        const bgStyle = opt.value ? `background-color: ${opt.value};` : `background-color: transparent; border-style: dashed;`;
        const innerSymbol = opt.value === "" ? "∅" : "";
        return `<button type="button" class="level-color-swatch ${isActive ? "active" : ""}" data-color-value="${escapeHtml(opt.value)}" title="${escapeHtml(opt.label)}" style="${bgStyle}">${innerSymbol}</button>`;
    }).join("");
}

function renderParametersBuilder(assignment) {
    const container = document.getElementById("parametersBuilder");
    if (!container) return;

    container.innerHTML = assignment.parameters.map((parameter, parameterIndex) => `
        <div class="parameter-builder" data-parameter-id="${escapeHtml(parameter.id)}">
            <div class="builder-header" style="padding: 15px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <span class="section-label">CRITERIUM ${String(parameterIndex + 1).padStart(2, "0")}</span>
                    <input type="text" class="parameter-title-input" value="${escapeHtml(parameter.title || "")}" placeholder="Naam van criterium">
                </div>
                <button type="button" class="danger-button" data-delete-parameter="${escapeHtml(parameter.id)}">Verwijderen</button>
            </div>
            <div class="levels-builder" style="padding: 15px; border-top: 1px solid var(--border);">
                <div class="levels-builder-header" style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                    <strong>Niveaus</strong>
                    <button type="button" class="secondary-button" data-add-level="${escapeHtml(parameter.id)}">+ Niveau</button>
                </div>
                <div class="level-builder-list">
                    ${(parameter.levels || []).map((level, levelIndex) => `
                        <div class="level-builder" data-level-id="${escapeHtml(level.id)}">
                            <div class="level-number">${levelIndex + 1}</div>
                            <div class="level-score-input">
                                <input type="number" value="${escapeHtml(String(level.score ?? ""))}" data-level-score placeholder="Score">
                            </div>
                            <div class="level-color-picker">
                                ${renderColorSwatchesHtml(level.color || "")}
                            </div>
                            <div class="level-explanation-input">
                                <input type="text" value="${escapeHtml(level.explanation || "")}" data-level-explanation placeholder="Omschrijving">
                            </div>
                            <button type="button" class="icon-button danger" data-delete-level="${escapeHtml(parameter.id)}" data-level-id="${escapeHtml(level.id)}">×</button>
                        </div>
                    `).join("")}
                </div>
            </div>
        </div>
    `).join("");

    container.querySelectorAll(".parameter-title-input").forEach(input => {
        input.addEventListener("input", () => {
            const builder = input.closest(".parameter-builder");
            const parameter = assignment.parameters.find(item => item.id === builder.dataset.parameterId);
            if (parameter) parameter.title = input.value;
        });
    });

    container.querySelectorAll(".level-builder").forEach(levelElement => {
        const parameterElement = levelElement.closest(".parameter-builder");
        const parameter = assignment.parameters.find(item => item.id === parameterElement.dataset.parameterId);
        if (!parameter) return;
        const level = parameter.levels.find(item => item.id === levelElement.dataset.levelId);
        if (!level) return;

        levelElement.querySelector("[data-level-score]").addEventListener("input", (e) => { level.score = Number(e.target.value); });
        levelElement.querySelector("[data-level-explanation]").addEventListener("input", (e) => { level.explanation = e.target.value; });

        levelElement.querySelectorAll(".level-color-swatch").forEach(swatch => {
            swatch.addEventListener("click", () => {
                level.color = swatch.dataset.colorValue || "";
                levelElement.querySelectorAll(".level-color-swatch").forEach(s => s.classList.remove("active"));
                swatch.classList.add("active");
            });
        });
    });

    container.querySelectorAll("[data-add-level]").forEach(button => {
        button.addEventListener("click", () => {
            const parameter = assignment.parameters.find(item => item.id === button.dataset.addLevel);
            if (!parameter) return;
            const existingScores = parameter.levels.map(l => Number(l.score)).filter(s => !Number.isNaN(s));
            let newScore = existingScores.length ? Math.min(...existingScores) - 1 : 1;
            parameter.levels.push({ id: createId("level_"), score: newScore, title: "", explanation: "", color: "" });
            renderParametersBuilder(assignment);
        });
    });

    container.querySelectorAll("[data-delete-level]").forEach(button => {
        button.addEventListener("click", () => {
            const parameter = assignment.parameters.find(item => item.id === button.dataset.deleteLevel);
            if (!parameter) return;
            if (parameter.levels.length <= 1) {
                showToast("Minstens één niveau vereist.");
                return;
            }
            parameter.levels = parameter.levels.filter(l => l.id !== button.dataset.levelId);
            renderParametersBuilder(assignment);
        });
    });

    container.querySelectorAll("[data-delete-parameter]").forEach(button => {
        button.addEventListener("click", () => {
            if (assignment.parameters.length <= 1) {
                showToast("Minstens één criterium vereist.");
                return;
            }
            if (!confirm("Criterium verwijderen?")) return;
            assignment.parameters = assignment.parameters.filter(p => p.id !== button.dataset.deleteParameter);
            renderParametersBuilder(assignment);
        });
    });
}

function addParameter() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    assignment.parameters.push({
        id: createId("parameter_"),
        title: `Parameter ${assignment.parameters.length + 1}`,
        levels: [
            { id: createId("level_"), score: 1, title: "", explanation: "", color: "" },
            { id: createId("level_"), score: 2, title: "", explanation: "", color: "" },
            { id: createId("level_"), score: 3, title: "", explanation: "", color: "" },
            { id: createId("level_"), score: 4, title: "", explanation: "", color: "" }
        ]
    });
    renderParametersBuilder(assignment);
}

async function saveAssignment() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    const title = document.getElementById("assignmentTitle")?.value.trim();
    if (!title) {
        showToast("Geef de opdracht een naam.");
        return;
    }
    assignment.title = title;
    const catInput = document.getElementById("assignmentCategory");
    if (catInput) assignment.category = catInput.value.trim();

    assignment.parameters.forEach(p => p.levels.forEach(l => {
        l.score = Number(l.score);
        if (l.color === undefined) l.color = "";
    }));

    try {
        if (assignment.isNew) {
            delete assignment.isNew;
            await dbInsert("assignments", assignment);
        } else {
            await dbUpdate("assignments", assignment.id, assignment);
        }
        renderAssignments();
        renderEvaluationForm();
        showToast("Opdracht opgeslagen.");
    } catch (error) {
        showToast("Opslaan mislukt.");
    }
}

async function duplicateAssignment() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    const duplicate = JSON.parse(JSON.stringify(assignment));
    duplicate.id = createId("assignment_");
    duplicate.title = `${assignment.title} - kopie`;
    duplicate.parameters.forEach(p => {
        p.id = createId("parameter_");
        p.levels.forEach(l => l.id = createId("level_"));
    });
    try {
        const result = await dbInsert("assignments", duplicate);
        state.assignments.push(result);
        editingAssignmentId = result.id;
        renderAssignments();
        openAssignmentEditor();
        showToast("Opdracht gedupliceerd.");
    } catch (error) {
        showToast("Dupliceren mislukt.");
    }
}

async function deleteAssignment() {
    const assignment = getEditingAssignment();
    if (!assignment) return;
    if (!confirm(`Verwijder "${assignment.title}"?`)) return;
    try {
        await dbDelete("assignments", assignment.id);
        state.assignments = state.assignments.filter(item => item.id !== assignment.id);
        editingAssignmentId = null;
        document.getElementById("assignmentEditor")?.classList.add("hidden");
        document.getElementById("assignmentEditorEmpty")?.classList.remove("hidden");
        renderAssignments();
        showToast("Opdracht verwijderd.");
    } catch (error) {
        showToast("Verwijderen mislukt.");
    }
}

function getEditingAssignment() {
    return editingAssignmentId ? state.assignments.find(a => a.id === editingAssignmentId) || null : null;
}

function renderAssignments() {
    const container = document.getElementById("assignmentList");
    if (!container) return;
    if (!state.assignments.length) {
        container.innerHTML = `<div class="empty-state"><h3>Nog geen opdrachten</h3></div>`;
        return;
    }
    const sorted = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    container.innerHTML = sorted.map((assignment, index) => {
        const active = assignment.id === editingAssignmentId;
        const parameterCount = assignment.parameters?.length || 0;
        return `
            <div class="assignment-item ${active ? "active" : ""}">
                <button type="button" class="assignment-item-main" data-assignment-id="${escapeHtml(assignment.id)}">
                    <strong>${escapeHtml(assignment.title)}</strong>
                    <span>${assignment.category ? `[${escapeHtml(assignment.category)}] ` : ''}${parameterCount} criteria</span>
                </button>
                <div class="assignment-order-actions">
                    <button type="button" class="order-btn" data-move-up="${escapeHtml(assignment.id)}" ${index === 0 ? "disabled" : ""}>▲</button>
                    <button type="button" class="order-btn" data-move-down="${escapeHtml(assignment.id)}" ${index === sorted.length - 1 ? "disabled" : ""}>▼</button>
                </div>
            </div>
        `;
    }).join("");

    container.querySelectorAll("[data-assignment-id]").forEach(btn => {
        btn.addEventListener("click", () => {
            editingAssignmentId = btn.dataset.assignmentId;
            renderAssignments();
            openAssignmentEditor();
        });
    });

    container.querySelectorAll("[data-move-up]").forEach(btn => {
        btn.addEventListener("click", (e) => { e.stopPropagation(); moveAssignment(btn.dataset.moveUp, -1); });
    });
    container.querySelectorAll("[data-move-down]").forEach(btn => {
        btn.addEventListener("click", (e) => { e.stopPropagation(); moveAssignment(btn.dataset.moveDown, 1); });
    });
}

async function moveAssignment(assignmentId, direction) {
    const sorted = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const currentIndex = sorted.findIndex(a => a.id === assignmentId);
    const targetIndex = currentIndex + direction;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;

    const current = sorted[currentIndex];
    const target = sorted[targetIndex];
    const temp = current.order ?? currentIndex;
    current.order = target.order ?? targetIndex;
    target.order = temp;

    renderAssignments();
    await Promise.all([
        dbUpdate("assignments", current.id, { order: current.order }),
        dbUpdate("assignments", target.id, { order: target.order })
    ]);
}

function setupStudentEvents() {
    document.getElementById("newClass")?.addEventListener("click", createClass);
    document.getElementById("newClassGroup")?.addEventListener("click", startNewClassGroup);
    document.getElementById("saveClassGroup")?.addEventListener("click", saveClassGroup);
    document.getElementById("deleteClassGroup")?.addEventListener("click", deleteClassGroup);

    document.getElementById("addStudent")?.addEventListener("click", addStudent);
    document.getElementById("newStudentName")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            addStudent();
        }
    });

    document.getElementById("openBulkImport")?.addEventListener("click", openBulkImportModal);
    document.getElementById("closeBulkImport")?.addEventListener("click", closeBulkImportModal);
    document.getElementById("cancelBulkImport")?.addEventListener("click", closeBulkImportModal);
    document.getElementById("bulkImportBackdrop")?.addEventListener("click", closeBulkImportModal);
    document.getElementById("bulkImportTextarea")?.addEventListener("input", updateBulkImportPreview);
    document.getElementById("confirmBulkImport")?.addEventListener("click", confirmBulkImport);

    document.getElementById("editClass")?.addEventListener("click", editClass);
    document.getElementById("deleteClass")?.addEventListener("click", deleteClass);
    document.getElementById("saveStudentName")?.addEventListener("click", saveStudentName);
    document.getElementById("studentNameEdit")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            saveStudentName();
        }
    });
    document.getElementById("saveStudentClass")?.addEventListener("click", saveStudentClass);
    document.getElementById("closeStudentDetail")?.addEventListener("click", () => {
        document.getElementById("studentDetail")?.classList.add("hidden");
    });
    document.getElementById("exportClassCsvBtn")?.addEventListener("click", exportClassToCsv);

    document.querySelectorAll(".class-tab").forEach(tab => {
        tab.addEventListener("click", (e) => {
            document.querySelectorAll(".class-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".class-tab-content").forEach(c => c.classList.add("hidden"));
            e.currentTarget.classList.add("active");
            const targetId = e.currentTarget.dataset.tabTarget;
            document.getElementById(targetId)?.classList.remove("hidden");
            renderClassContent();
        });
    });
}

function parseBulkStudentNames(rawText, classId) {
    const existingNames = new Set(
        state.students
            .filter(s => s.class_id === classId)
            .map(s => s.name.trim().toLowerCase())
    );
    const seenInPaste = new Set();
    const validNames = [];

    (rawText || "").split(/\r?\n/).forEach(line => {
        const cleaned = line.replace(/\s+/g, " ").trim();
        if (!cleaned) return;
        const lower = cleaned.toLowerCase();
        if (existingNames.has(lower) || seenInPaste.has(lower)) return;
        seenInPaste.add(lower);
        validNames.push(cleaned);
    });

    return validNames;
}

function openBulkImportModal() {
    if (!selectedClassId || isGroupSelection(selectedClassId)) {
        showToast("Selecteer eerst een klas.");
        return;
    }
    const modal = document.getElementById("bulkImportModal");
    const textarea = document.getElementById("bulkImportTextarea");
    if (!modal || !textarea) return;

    textarea.value = "";
    updateBulkImportPreview();
    modal.classList.remove("hidden");
    setTimeout(() => textarea.focus(), 0);
}

function closeBulkImportModal() {
    document.getElementById("bulkImportModal")?.classList.add("hidden");
}

function updateBulkImportPreview() {
    const textarea = document.getElementById("bulkImportTextarea");
    const preview = document.getElementById("bulkImportPreviewCount");
    if (!textarea || !preview || !selectedClassId) return;

    const names = parseBulkStudentNames(textarea.value, selectedClassId);
    preview.textContent = `${names.length} nieuwe leerling${names.length === 1 ? "" : "en"} gedetecteerd`;
}

async function confirmBulkImport() {
    if (!selectedClassId || isGroupSelection(selectedClassId)) {
        showToast("Selecteer eerst een klas.");
        return;
    }
    const textarea = document.getElementById("bulkImportTextarea");
    const confirmBtn = document.getElementById("confirmBulkImport");
    if (!textarea) return;

    const namesToImport = parseBulkStudentNames(textarea.value, selectedClassId);
    if (!namesToImport.length) {
        showToast("Geen nieuwe namen gevonden om te importeren.");
        return;
    }

    if (confirmBtn) confirmBtn.disabled = true;

    try {
        const now = new Date().toISOString();
        const createdStudents = await Promise.all(
            namesToImport.map(name => {
                const student = {
                    id: createId("student_"),
                    name,
                    class_id: selectedClassId,
                    created_at: now
                };
                return dbInsert("students", student);
            })
        );

        state.students.push(...createdStudents);
        closeBulkImportModal();
        renderAll();
        showToast(`${createdStudents.length} leerling${createdStudents.length === 1 ? "" : "en"} geïmporteerd.`);
    } catch (error) {
        console.error(error);
        showToast("Importeren mislukt.");
    } finally {
        if (confirmBtn) confirmBtn.disabled = false;
    }
}

async function createClass() {
    const name = prompt("Naam van de nieuwe klas:");
    if (!name?.trim()) return;
    const category = prompt("Categorie van de klas (bijv. 3de jaar, 4de jaar):", "") || "";
    const cls = { id: createId("class_"), name: name.trim(), category: category.trim(), created_at: new Date().toISOString() };
    try {
        const result = await dbInsert("classes", cls);
        state.classes.push(result);
        selectedClassId = result.id;
        editingClassGroupId = null;
        renderAll();
        showToast("Klas aangemaakt.");
    } catch (error) {
        showToast("Mislukt.");
    }
}

function startNewClassGroup() {
    editingClassGroupId = "NEW";
    draftGroupClassIds = [];
    document.getElementById("classGroupNameInput").value = "";
    renderClassGroups();
    renderClasses();
    renderClassContent();
}

function openClassGroupEditor(groupId) {
    const group = state.class_groups.find(g => g.id === groupId);
    if (!group) return;
    editingClassGroupId = group.id;
    draftGroupClassIds = [...(group.class_ids || [])].filter(cid => state.classes.some(c => c.id === cid));
    document.getElementById("classGroupNameInput").value = group.name || "";
    renderClassGroups();
    renderClasses();
    renderClassContent();
}

function renderClassGroups() {
    const container = document.getElementById("classGroupList");
    if (!container) return;
    if (!state.class_groups.length) {
        container.innerHTML = `<div class="empty-state small" style="padding: 12px 5px;">Nog geen klasgroepen.</div>`;
        return;
    }
    const sorted = [...state.class_groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    container.innerHTML = sorted.map(grp => {
        const validIds = (grp.class_ids || []).filter(cid => state.classes.some(c => c.id === cid));
        const studentCount = state.students.filter(s => validIds.includes(s.class_id)).length;
        const isActive = editingClassGroupId === grp.id;
        return `
            <div class="class-item ${isActive ? "active" : ""}" data-group-id="${escapeHtml(grp.id)}">
                <div class="class-item-name">${escapeHtml(grp.name)} <span class="muted" style="font-size:10px;">(${validIds.length} kl.)</span></div>
                <div class="class-item-count">${studentCount}</div>
            </div>
        `;
    }).join("");

    container.querySelectorAll("[data-group-id]").forEach(item => {
        item.addEventListener("click", () => {
            openClassGroupEditor(item.dataset.groupId);
        });
    });
}

function renderClassGroupBuilder() {
    const availableBox = document.getElementById("availableClassesForGroup");
    const selectedBox = document.getElementById("selectedClassesForGroup");
    const heading = document.getElementById("classGroupHeading");
    const deleteBtn = document.getElementById("deleteClassGroup");
    if (!availableBox || !selectedBox) return;

    const existingGroup = editingClassGroupId && editingClassGroupId !== "NEW"
        ? state.class_groups.find(g => g.id === editingClassGroupId)
        : null;

    if (heading) {
        heading.textContent = existingGroup ? existingGroup.name : "Nieuwe klasgroep";
    }
    if (deleteBtn) {
        deleteBtn.classList.toggle("hidden", !existingGroup);
    }

    const sortedAvailable = [...state.classes]
        .filter(c => !draftGroupClassIds.includes(c.id))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    if (!sortedAvailable.length) {
        availableBox.innerHTML = `<div class="empty-state small">Alle klassen zijn toegevoegd.</div>`;
    } else {
        availableBox.innerHTML = sortedAvailable.map(cls => {
            const count = state.students.filter(s => s.class_id === cls.id).length;
            return `
                <div class="group-class-row">
                    <div class="group-class-row-info">
                        <span>${escapeHtml(cls.name)}</span>
                        <span class="muted" style="font-weight: 500; font-size: 11px;">(${count} lln.)</span>
                    </div>
                    <button type="button" class="group-mini-btn" data-add-to-group="${escapeHtml(cls.id)}">+ Toevoegen</button>
                </div>
            `;
        }).join("");
    }

    if (!draftGroupClassIds.length) {
        selectedBox.innerHTML = `<div class="empty-state small">Klik links op klassen om ze in volgorde toe te voegen.</div>`;
    } else {
        selectedBox.innerHTML = draftGroupClassIds.map((cid, idx) => {
            const cls = state.classes.find(c => c.id === cid);
            if (!cls) return "";
            const count = state.students.filter(s => s.class_id === cls.id).length;
            return `
                <div class="group-class-row">
                    <div class="group-class-row-info">
                        <span class="group-order-badge">${idx + 1}</span>
                        <span>${escapeHtml(cls.name)}</span>
                        <span class="muted" style="font-weight: 500; font-size: 11px;">(${count} lln.)</span>
                    </div>
                    <div class="group-row-actions">
                        <button type="button" class="group-mini-btn" data-group-move-up="${idx}" ${idx === 0 ? "disabled" : ""}>▲</button>
                        <button type="button" class="group-mini-btn" data-group-move-down="${idx}" ${idx === draftGroupClassIds.length - 1 ? "disabled" : ""}>▼</button>
                        <button type="button" class="group-mini-btn danger" data-remove-from-group="${escapeHtml(cid)}">×</button>
                    </div>
                </div>
            `;
        }).join("");
    }

    availableBox.querySelectorAll("[data-add-to-group]").forEach(btn => {
        btn.addEventListener("click", () => {
            const cid = btn.dataset.addToGroup;
            if (!draftGroupClassIds.includes(cid)) {
                draftGroupClassIds.push(cid);
                renderClassGroupBuilder();
            }
        });
    });

    selectedBox.querySelectorAll("[data-group-move-up]").forEach(btn => {
        btn.addEventListener("click", () => {
            const idx = Number(btn.dataset.groupMoveUp);
            if (idx > 0) {
                [draftGroupClassIds[idx - 1], draftGroupClassIds[idx]] = [draftGroupClassIds[idx], draftGroupClassIds[idx - 1]];
                renderClassGroupBuilder();
            }
        });
    });

    selectedBox.querySelectorAll("[data-group-move-down]").forEach(btn => {
        btn.addEventListener("click", () => {
            const idx = Number(btn.dataset.groupMoveDown);
            if (idx < draftGroupClassIds.length - 1) {
                [draftGroupClassIds[idx], draftGroupClassIds[idx + 1]] = [draftGroupClassIds[idx + 1], draftGroupClassIds[idx]];
                renderClassGroupBuilder();
            }
        });
    });

    selectedBox.querySelectorAll("[data-remove-from-group]").forEach(btn => {
        btn.addEventListener("click", () => {
            draftGroupClassIds = draftGroupClassIds.filter(id => id !== btn.dataset.removeFromGroup);
            renderClassGroupBuilder();
        });
    });
}

async function saveClassGroup() {
    const name = document.getElementById("classGroupNameInput")?.value.trim();
    if (!name) {
        showToast("Geef de klasgroep een naam.");
        return;
    }
    if (draftGroupClassIds.length < 2) {
        showToast("Selecteer minstens twee klassen voor een klasgroep.");
        return;
    }

    try {
        if (editingClassGroupId && editingClassGroupId !== "NEW") {
            await dbUpdate("class_groups", editingClassGroupId, {
                name,
                class_ids: [...draftGroupClassIds]
            });
            const grp = state.class_groups.find(g => g.id === editingClassGroupId);
            if (grp) {
                grp.name = name;
                grp.class_ids = [...draftGroupClassIds];
            }
            showToast("Klasgroep bijgewerkt.");
        } else {
            const newGroup = {
                id: createId("group_"),
                name,
                class_ids: [...draftGroupClassIds],
                created_at: new Date().toISOString()
            };
            const result = await dbInsert("class_groups", newGroup);
            state.class_groups.push(result);
            editingClassGroupId = result.id;
            showToast("Klasgroep opgeslagen.");
        }
        renderAll();
    } catch (error) {
        console.error(error);
        showToast("Opslaan van klasgroep mislukt.");
    }
}

async function deleteClassGroup() {
    if (!editingClassGroupId || editingClassGroupId === "NEW") return;
    const grp = state.class_groups.find(g => g.id === editingClassGroupId);
    if (!grp) return;
    if (!confirm(`Klasgroep "${grp.name}" verwijderen?`)) return;

    try {
        await dbDelete("class_groups", grp.id);
        state.class_groups = state.class_groups.filter(g => g.id !== grp.id);
        if (selectedClassId === grp.id) {
            selectedClassId = null;
            selectedStudentId = null;
        }
        editingClassGroupId = null;
        renderAll();
        showToast("Klasgroep verwijderd.");
    } catch (error) {
        showToast("Verwijderen mislukt.");
    }
}

function renderClasses() {
    const container = document.getElementById("classList");
    if (!container) return;
    if (!state.classes.length) {
        container.innerHTML = `<div class="empty-state small">Nog geen klassen.</div>`;
        return;
    }
    const sorted = [...state.classes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    container.innerHTML = sorted.map(cls => {
        const count = state.students.filter(s => s.class_id === cls.id).length;
        const isActive = !editingClassGroupId && cls.id === selectedClassId;
        return `
            <div class="class-item ${isActive ? "active" : ""}" data-class-id="${escapeHtml(cls.id)}">
                <div class="class-item-name">${escapeHtml(cls.name)} ${cls.category ? `<span class="muted" style="font-size:10px;">(${escapeHtml(cls.category)})</span>` : ''}</div>
                <div class="class-item-count">${count}</div>
            </div>
        `;
    }).join("");

    container.querySelectorAll("[data-class-id]").forEach(item => {
        item.addEventListener("click", () => {
            editingClassGroupId = null;
            selectedClassId = item.dataset.classId;
            renderAll();
        });
    });
}

function renderClassContent() {
    const empty = document.getElementById("classEmpty");
    const content = document.getElementById("classContent");
    const groupContent = document.getElementById("classGroupContent");
    if (!empty || !content || !groupContent) return;

    if (editingClassGroupId) {
        empty.classList.add("hidden");
        content.classList.add("hidden");
        groupContent.classList.remove("hidden");
        renderClassGroupBuilder();
        return;
    }

    groupContent.classList.add("hidden");

    const cls = state.classes.find(item => item.id === selectedClassId);
    if (!cls) {
        empty.classList.remove("hidden");
        content.classList.add("hidden");
        return;
    }

    empty.classList.add("hidden");
    content.classList.remove("hidden");

    document.getElementById("classTitle").textContent = `${cls.name} ${cls.category ? `(${cls.category})` : ''}`;
    
    const catInput = document.getElementById("classCategoryInput");
    if (catInput) {
        catInput.value = cls.category || "";
        catInput.onchange = async () => {
            cls.category = catInput.value.trim();
            await dbUpdate("classes", cls.id, { category: cls.category });
            renderClasses();
            showToast("Klascategorie opgeslagen.");
        };
    }

    const students = state.students.filter(s => s.class_id === cls.id);
    document.getElementById("classStudentCount").textContent = students.length;

    renderStudentsTable(students);
    renderClassScoreOverview();
}

function renderStudentsTable(students) {
    const container = document.getElementById("studentsTable");
    if (!container) return;
    if (!students.length) {
        container.innerHTML = `<div class="empty-state small">Voeg een leerling toe of gebruik bulk importeren.</div>`;
        return;
    }
    const sorted = [...students].sort(compareByLastName);
    container.innerHTML = `
        <table class="students-table">
            <thead><tr><th>LEERLING</th><th>EVALUATIES</th><th></th></tr></thead>
            <tbody>
                ${sorted.map(student => {
                    const evals = state.evaluations.filter(e => e.student_id === student.id).length;
                    return `
                        <tr>
                            <td><strong>${escapeHtml(student.name)}</strong></td>
                            <td>${evals}</td>
                            <td>
                                <div class="table-actions">
                                    <button type="button" class="table-action" data-edit-student="${escapeHtml(student.id)}">Bewerken</button>
                                    <button type="button" class="table-action" data-student-detail="${escapeHtml(student.id)}">Bekijken</button>
                                    <button type="button" class="table-action" data-delete-student="${escapeHtml(student.id)}">Verwijderen</button>
                                </div>
                            </td>
                        </tr>
                    `;
                }).join("")}
            </tbody>
        </table>
    `;

    container.querySelectorAll("[data-edit-student]").forEach(btn => {
        btn.addEventListener("click", () => openStudentDetail(btn.dataset.editStudent, true));
    });
    container.querySelectorAll("[data-student-detail]").forEach(btn => {
        btn.addEventListener("click", () => openStudentDetail(btn.dataset.studentDetail, false));
    });
    container.querySelectorAll("[data-delete-student]").forEach(btn => {
        btn.addEventListener("click", async () => {
            if (!confirm("Leerling verwijderen?")) return;
            await dbDelete("students", btn.dataset.deleteStudent);
            state.students = state.students.filter(s => s.id !== btn.dataset.deleteStudent);
            if (selectedStudentId === btn.dataset.deleteStudent) {
                selectedStudentId = null;
                setEvaluationDirty(false);
            }
            renderAll();
            showToast("Leerling verwijderd.");
        });
    });
}

function renderClassScoreOverview() {
    const container = document.getElementById("classScoresContainer");
    if (!container) return;

    const students = state.students.filter(s => s.class_id === selectedClassId);
    const allAssignments = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const activeAssignments = allAssignments.filter(assignment => {
        return students.some(student => hasEvaluation(student.id, assignment.id));
    });

    if (!students.length || !activeAssignments.length) {
        container.innerHTML = `<div class="empty-state small">Geen opdrachten met evaluaties gevonden voor deze klas.</div>`;
        return;
    }

    students.sort(compareByLastName);

    let html = `
        <div class="score-table-wrapper">
            <table class="score-table">
                <thead>
                    <tr>
                        <th class="sticky-col">Leerling</th>
                        ${activeAssignments.map(a => `<th>${escapeHtml(a.title)}</th>`).join("")}
                    </tr>
                </thead>
                <tbody>
    `;

    students.forEach(student => {
        html += `<tr><td class="sticky-col"><strong>${escapeHtml(student.name)}</strong></td>`;
        activeAssignments.map(assignment => {
            const evaluation = getLatestEvaluation(student.id, assignment.id);
            const score = calculateEvaluationScore(evaluation, assignment);
            html += `<td>${getScoreBadgeHtml(score)}</td>`;
        });
        html += `</tr>`;
    });

    html += `</tbody><tfoot><tr><td class="sticky-col"><strong>Klasgemiddelde</strong></td>`;
    activeAssignments.forEach(assignment => {
        let totalPctSum = 0;
        let countEvaluated = 0;

        students.forEach(student => {
            const evaluation = getLatestEvaluation(student.id, assignment.id);
            const score = calculateEvaluationScore(evaluation, assignment);
            if (score && score.max > 0) {
                totalPctSum += (score.total / score.max) * 100;
                countEvaluated++;
            }
        });

        if (countEvaluated > 0) {
            const avgPct = Math.round(totalPctSum / countEvaluated);
            let avgColorClass = "score-low";
            if (avgPct >= 61) avgColorClass = "score-high";
            else if (avgPct >= 50) avgColorClass = "score-medium";

            html += `<td><span class="score-tag ${avgColorClass}">${avgPct}%</span></td>`;
        } else {
            html += `<td><span class="no-score">—</span></td>`;
        }
    });
    html += `</tr></tfoot></table></div>`;

    container.innerHTML = html;
}

function exportClassToCsv() {
    if (!selectedClassId || isGroupSelection(selectedClassId)) {
        showToast("Selecteer eerst een klas.");
        return;
    }

    const cls = state.classes.find(c => c.id === selectedClassId);
    const students = state.students.filter(s => s.class_id === selectedClassId);
    const allAssignments = [...state.assignments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const assignments = allAssignments.filter(assignment => students.some(student => hasEvaluation(student.id, assignment.id)));

    if (!students.length || !assignments.length) {
        showToast("Geen data om te exporteren.");
        return;
    }

    students.sort(compareByLastName);

    const headers = ["Leerling", ...assignments.map(a => `"${a.title.replace(/"/g, '""')}"`), "Totaal Behaald", "Totaal Max", "Percentage"];
    const rows = [headers.join(";")];

    students.forEach(student => {
        let totalAchieved = 0;
        let totalMax = 0;

        const rowScores = assignments.map(assignment => {
            const evaluation = getLatestEvaluation(student.id, assignment.id);
            const score = calculateEvaluationScore(evaluation, assignment);
            if (score && score.max > 0) {
                totalAchieved += score.total;
                totalMax += score.max;
                return `"${score.total}/${score.max}"`;
            }
            return '""';
        });

        const percentageStr = totalMax > 0 ? `"${Math.round((totalAchieved / totalMax) * 100)}%"` : '""';
        const row = [
            `"${student.name.replace(/"/g, '""')}"`,
            ...rowScores,
            totalMax > 0 ? totalAchieved : '""',
            totalMax > 0 ? totalMax : '""',
            percentageStr
        ];
        rows.push(row.join(";"));
    });

    const csvContent = "\uFEFF" + rows.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Puntenoverzicht_${cls ? cls.name : "Klas"}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    showToast("CSV-bestand gedownload voor Excel.");
}

async function addStudent() {
    if (!selectedClassId || isGroupSelection(selectedClassId)) {
        showToast("Selecteer eerst een klas.");
        return;
    }
    const input = document.getElementById("newStudentName");
    const name = input?.value.trim();
    if (!name) return;

    const student = { id: createId("student_"), name, class_id: selectedClassId, created_at: new Date().toISOString() };
    try {
        const result = await dbInsert("students", student);
        state.students.push(result);
        if (input) input.value = "";
        renderAll();
        showToast("Leerling toegevoegd.");
    } catch (error) {
        showToast("Mislukt.");
    }
}

async function editClass() {
    const cls = state.classes.find(item => item.id === selectedClassId);
    if (!cls) return;
    const name = prompt("Nieuwe naam:", cls.name);
    if (!name?.trim()) return;
    const category = prompt("Nieuwe categorie:", cls.category || "") || "";
    await dbUpdate("classes", cls.id, { name: name.trim(), category: category.trim() });
    cls.name = name.trim();
    cls.category = category.trim();
    renderAll();
    showToast("Klas aangepast.");
}

async function deleteClass() {
    const cls = state.classes.find(item => item.id === selectedClassId);
    if (!cls) return;
    if (!confirm(`Klas ${cls.name} verwijderen?`)) return;
    await dbDelete("classes", cls.id);
    state.classes = state.classes.filter(item => item.id !== cls.id);
    state.students = state.students.filter(s => s.class_id !== cls.id);

    for (const grp of state.class_groups) {
        if (grp.class_ids?.includes(cls.id)) {
            grp.class_ids = grp.class_ids.filter(id => id !== cls.id);
            await dbUpdate("class_groups", grp.id, { class_ids: grp.class_ids });
        }
    }

    selectedClassId = null;
    renderAll();
    showToast("Klas verwijderd.");
}

function openStudentDetail(studentId, focusName = false) {
    selectedDetailStudentId = studentId;
    const student = state.students.find(item => item.id === studentId);
    if (!student) return;

    const panel = document.getElementById("studentDetail");
    if (!panel) return;
    panel.classList.remove("hidden");
    document.getElementById("studentDetailName").textContent = student.name;

    const nameInput = document.getElementById("studentNameEdit");
    if (nameInput) {
        nameInput.value = student.name;
        if (focusName) {
            setTimeout(() => {
                nameInput.focus();
                nameInput.select();
            }, 0);
        }
    }

    const select = document.getElementById("studentClassChange");
    if (select) {
        const sorted = [...state.classes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        select.innerHTML = sorted.map(cls => `<option value="${escapeHtml(cls.id)}">${escapeHtml(cls.name)}</option>`).join("");
        select.value = student.class_id;
    }

    renderStudentEvaluationHistory();
}

async function saveStudentName() {
    const input = document.getElementById("studentNameEdit");
    if (!input || !selectedDetailStudentId) return;

    const newName = input.value.trim();
    if (!newName) {
        showToast("Vul een geldige naam in.");
        return;
    }

    const student = state.students.find(s => s.id === selectedDetailStudentId);
    if (!student) return;

    if (student.name === newName) {
        showToast("Naam is ongewijzigd.");
        return;
    }

    try {
        await dbUpdate("students", selectedDetailStudentId, { name: newName });
        student.name = newName;
        document.getElementById("studentDetailName").textContent = newName;
        renderAll();
        showToast("Naam van leerling aangepast.");
    } catch (error) {
        console.error(error);
        showToast("Kon naam niet aanpassen.");
    }
}

function renderStudentEvaluationHistory() {
    const container = document.getElementById("studentEvaluationHistory");
    if (!container || !selectedDetailStudentId) return;

    const evaluations = state.evaluations.filter(e => e.student_id === selectedDetailStudentId);
    if (!evaluations.length) {
        container.innerHTML = "<p class='muted' style='font-size: 12px;'>Deze leerling heeft nog geen evaluaties.</p>";
        return;
    }

    container.innerHTML = evaluations.map(evaluation => {
        const assignment = state.assignments.find(a => a.id === evaluation.assignment_id);
        const score = calculateEvaluationScore(evaluation, assignment);
        const date = formatDate(evaluation.evaluation_date || evaluation.created_at);
        const feedbackText = evaluation.feedback ? `<div class="muted" style="font-size: 11px; margin-top: 4px;"><strong>Feedback:</strong> ${escapeHtml(evaluation.feedback)}</div>` : "";
        return `
            <div class="history-item" style="flex-direction: column; align-items: stretch; gap: 8px; padding: 10px 0; border-bottom: 1px solid var(--border);">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div>
                        <strong>${assignment ? escapeHtml(assignment.title) : "Onbekende opdracht"}</strong> ${assignment?.category ? `[${escapeHtml(assignment.category)}]` : ''}
                        <div class="muted" style="font-size: 10px;">Datum: ${date} ${evaluation.attempt_number > 1 ? `(Herkansing ${evaluation.attempt_number})` : ""}</div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 15px;">
                        <span class="history-score">${score === null ? "—" : `${score.total} /${score.max}`}</span>
                        <button class="danger-button" style="padding: 5px 10px; font-size: 10px;" data-delete-eval="${escapeHtml(evaluation.id)}">Wissen</button>
                    </div>
                </div>
                ${feedbackText}
            </div>
        `;
    }).join("");

    container.querySelectorAll("[data-delete-eval]").forEach(btn => {
        btn.addEventListener("click", async () => {
            if (!confirm("Wil je deze evaluatie definitief wissen?")) return;
            try {
                await dbDelete("evaluations", btn.dataset.deleteEval);
                state.evaluations = state.evaluations.filter(e => e.id !== btn.dataset.deleteEval);
                renderStudentEvaluationHistory();
                renderEvaluationStudents();
                renderClassContent();
                showToast("Evaluatie gewist.");
            } catch (error) {
                showToast("Kon evaluatie niet wissen.");
            }
        });
    });
}

async function saveStudentClass() {
    const select = document.getElementById("studentClassChange");
    if (!select || !selectedDetailStudentId) return;
    await dbUpdate("students", selectedDetailStudentId, { class_id: select.value });
    const student = state.students.find(s => s.id === selectedDetailStudentId);
    if (student) student.class_id = select.value;
    document.getElementById("studentDetail")?.classList.add("hidden");
    renderAll();
    showToast("Klas van leerling aangepast.");
}

function exportSelectedStudent() {
    if (!selectedStudentId || !selectedAssignmentId) {
        showToast("Selecteer eerst een opdracht en leerling.");
        return;
    }
    if (hasUnsavedEvaluationChanges) {
        if (!confirm("Er zijn nog niet-opgeslagen wijzigingen. De PDF wordt gegenereerd op basis van de laatst opgeslagen versie. Toch doorgaan?")) {
            return;
        }
    }
    const evaluation = getLatestEvaluation(selectedStudentId, selectedAssignmentId);
    if (!evaluation) {
        showToast("Geen evaluatie gevonden om te exporteren.");
        return;
    }
    const doc = buildStudentPdf(evaluation);
    if (!doc) return;
    const student = state.students.find(s => s.id === selectedStudentId);
    const assignment = state.assignments.find(a => a.id === selectedAssignmentId);
    doc.save(`${student?.name || "Leerling"} - ${assignment?.title || "Evaluatie"}.pdf`);
    showToast("PDF gegenereerd.");
}

function exportSelectedClass() {
    if (!selectedClassId || !selectedAssignmentId) {
        showToast("Selecteer eerst een klas en een opdracht.");
        return;
    }
    if (hasUnsavedEvaluationChanges) {
        if (!confirm("Er zijn nog niet-opgeslagen wijzigingen. De PDF wordt gegenereerd op basis van de laatst opgeslagen versies. Toch doorgaan?")) {
            return;
        }
    }
    const classStudents = getStudentsForSelection(selectedClassId);
    const group = state.class_groups.find(g => g.id === selectedClassId);
    const cls = state.classes.find(c => c.id === selectedClassId);
    const targetName = group ? group.name : (cls?.name || "");
    const assignment = state.assignments.find(a => a.id === selectedAssignmentId);

    if (!classStudents.length) {
        showToast("Geen leerlingen in deze selectie.");
        return;
    }

    let masterDoc = null;
    let evaluatedCount = 0;

    classStudents.forEach(student => {
        const evaluation = getLatestEvaluation(student.id, selectedAssignmentId);
        if (!evaluation) return;
        evaluatedCount++;
        if (!masterDoc) {
            masterDoc = buildStudentPdf(evaluation);
        } else {
            masterDoc.addPage();
            buildStudentPdf(evaluation, masterDoc);
        }
    });

    if (!masterDoc || evaluatedCount === 0) {
        showToast("Geen ingevulde evaluaties in deze selectie.");
        return;
    }

    masterDoc.save(`Klas ${targetName} - ${assignment?.title || "Evaluaties"}.pdf`);
    showToast(`PDF voor ${evaluatedCount} leerling(en) gegenereerd.`);
}

function buildStudentPdf(evaluation, existingDoc = null) {
    const assignment = state.assignments.find(a => a.id === evaluation.assignment_id);
    const student = state.students.find(s => s.id === evaluation.student_id);
    const cls = state.classes.find(c => c.id === (student?.class_id || evaluation.class_id));

    if (!assignment || !student) return null;

    const { jsPDF } = window.jspdf;
    const doc = existingDoc || new jsPDF({ unit: "mm", format: "a4" });

    const ACCENT_COLOR = [42, 55, 177];
    const TEXT_MAIN = [23, 24, 33];
    const BORDER_COLOR = [228, 227, 232];
    const BG_LIGHT = [250, 249, 251];

    const marginX = 20;
    let currentY = 20;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(...ACCENT_COLOR);
    const splitTitle = doc.splitTextToSize(assignment.title, 170);
    doc.text(splitTitle, marginX, currentY);
    currentY += (splitTitle.length * 8) + 2;

    doc.setFontSize(16);
    doc.text(`${student.name} (${cls ? cls.name : "Geen klas"})`, marginX, currentY);
    currentY += 8;

    doc.setDrawColor(...BORDER_COLOR);
    doc.setLineWidth(0.5);
    doc.line(marginX, currentY, 190, currentY);
    currentY += 6;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const evalDate = formatDate(evaluation.evaluation_date || evaluation.created_at);
    let metaText = `Datum: ${evalDate}   |   Leerkracht: dhr. J. Vermote`;
    const recordTimer = evaluation.timer_seconds ?? timerSeconds;
    if (recordTimer > 0) {
        const mins = Math.floor(recordTimer / 60);
        const secs = recordTimer % 60;
        metaText += `   |   Spreekduur: ${mins}m ${secs}s`;
    }
    doc.text(metaText, marginX, currentY);
    currentY += 10;

    const excludedParams = evaluation.excluded_parameters || [];
    (assignment.parameters || []).forEach((param) => {
        const isExcluded = excludedParams.includes(param.id);
        const scoreData = evaluation.scores ? evaluation.scores[param.id] : null;
        const maxParamScore = param.levels && param.levels.length ? Math.max(...param.levels.map(l => Number(l.score))) : 0;

        let levelColorHex = "";
        if (!isExcluded && scoreData) {
            const matchedLevel = (param.levels || []).find(l => l.id === scoreData.level_id);
            levelColorHex = (matchedLevel?.color !== undefined ? matchedLevel.color : scoreData.color) || "";
        }

        const customRgb = hexToRgb(levelColorHex);
        const isWhiteBadge = levelColorHex.toLowerCase() === "#ffffff";
        const isDarkBadge = customRgb ? ((0.299 * customRgb[0] + 0.587 * customRgb[1] + 0.114 * customRgb[2]) / 255) < 0.52 : false;

        let achievedScoreText = isExcluded ? "Niet beoordeeld" : (scoreData ? `${scoreData.score} / ${maxParamScore}` : `— / ${maxParamScore}`);
        let explanationText = isExcluded ? "Dit criterium werd niet beoordeeld voor deze leerling." : (scoreData?.explanation || "Geen toelichting.");

        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        const splitExplanation = doc.splitTextToSize(explanationText, 162);
        const boxHeight = Math.max(16, 10 + (splitExplanation.length * 4));

        doc.setFillColor(...BG_LIGHT);
        doc.setDrawColor(...BORDER_COLOR);
        doc.roundedRect(marginX, currentY, 170, boxHeight, 2, 2, "FD");

        doc.setFillColor(...ACCENT_COLOR);
        doc.rect(marginX, currentY, 1.5, boxHeight, "F");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(...TEXT_MAIN);
        doc.text(param.title + (isExcluded ? " (Niet beoordeeld)" : ""), marginX + 4, currentY + 6);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);

        if (customRgb && !isExcluded) {
            const textWidth = doc.getTextWidth(achievedScoreText);
            const badgePaddingX = 3;
            const badgeWidth = textWidth + (badgePaddingX * 2);
            const badgeHeight = 6;
            const badgeRightX = 186;
            const badgeX = badgeRightX - badgeWidth;
            const badgeY = currentY + 1.8;

            doc.setFillColor(...customRgb);
            if (isWhiteBadge) {
                doc.setDrawColor(180, 180, 190);
                doc.setLineWidth(0.3);
                doc.roundedRect(badgeX, badgeY, badgeWidth, badgeHeight, 1.5, 1.5, "FD");
            } else {
                doc.roundedRect(badgeX, badgeY, badgeWidth, badgeHeight, 1.5, 1.5, "F");
            }

            if (isDarkBadge) {
                doc.setTextColor(255, 255, 255);
            } else {
                doc.setTextColor(...TEXT_MAIN);
            }
            doc.text(achievedScoreText, badgeRightX - badgePaddingX, currentY + 6, { align: "right" });
        } else {
            doc.setFontSize(11);
            doc.setTextColor(...ACCENT_COLOR);
            doc.text(achievedScoreText, 185, currentY + 6, { align: "right" });
        }

        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(115, 117, 130);
        doc.text(splitExplanation, marginX + 4, currentY + 12);

        currentY += boxHeight + 4;
    });

    if (evaluation.penalty_points > 0) {
        currentY += 2;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(192, 57, 43);
        doc.text(`Toegepaste minpunten / strafpunten: -${evaluation.penalty_points} punt(en)`, marginX, currentY);
        currentY += 6;
    }

    currentY += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...ACCENT_COLOR);
    doc.text("Feedback & Opmerkingen", marginX, currentY);
    currentY += 6;

    const feedbackText = evaluation.feedback?.trim() || "Geen bijkomende opmerkingen.";
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...TEXT_MAIN);
    const splitFeedback = doc.splitTextToSize(feedbackText, 170);
    doc.text(splitFeedback, marginX, currentY);
    currentY += (splitFeedback.length * 5) + 10;

    const scoreObj = calculateEvaluationScore(evaluation, assignment);
    const totalScoreText = scoreObj ? `${scoreObj.total} / ${scoreObj.max}` : "—";

    doc.setFillColor(...ACCENT_COLOR);
    doc.roundedRect(marginX, currentY, 170, 13, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(255, 255, 255);
    doc.text("TOTAALSCORE", marginX + 6, currentY + 8.5);
    doc.text(totalScoreText, 184, currentY + 8.5, { align: "right" });

    return doc;
}

function renderAll() {
    if (!isInitialized) return;
    renderAssignments();
    renderClasses();
    renderClassGroups();
    renderEvaluationSelectors();
    renderEvaluationStudents();
    renderEvaluationForm();
    renderClassContent();
    renderBulkExportSelectors();
}

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function formatDate(date) {
    if (!date) return "—";
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleDateString("nl-BE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function showToast(message) {
    const toast = document.getElementById("toast");
    const toastMessage = document.getElementById("toastMessage");
    if (!toast || !toastMessage) return;
    toastMessage.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timeout);
    showToast.timeout = setTimeout(() => toast.classList.remove("show"), 2500);
}

function getLastName(fullName) {
    if (!fullName) return "";
    const parts = fullName.trim().split(/\s+/);
    return parts.length > 1 ? parts.slice(1).join(" ") : parts[0];
}

function compareByLastName(a, b) {
    const lastNameA = getLastName(a.name);
    const lastNameB = getLastName(b.name);
    const cmp = lastNameA.localeCompare(lastNameB, undefined, { numeric: true, sensitivity: "base" });
    if (cmp !== 0) return cmp;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}
