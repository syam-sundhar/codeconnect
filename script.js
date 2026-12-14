// codeconnect-js.js (Add this at the very beginning of your existing script.js file)

// Group Selection Handler - Add this before any other code
let selectedGroupId = null;

// Check for selected group on page load
function checkGroupSelection() {
  selectedGroupId = localStorage.getItem('selectedGroupId');
  
  if (!selectedGroupId) {
    // No group selected, redirect to home page
    alert("Please select a group first");
    window.location.href = 'index.html';
    return false;
  }
  
  // Display group indicator
  displayGroupIndicator();
  return true;
}


// Display group name at top
async function displayGroupIndicator() {
  if (!selectedGroupId) return;
  
  try {
    const groupDoc = await getDoc(doc(db, "groups", selectedGroupId));
    if (groupDoc.exists()) {
      const groupData = groupDoc.data();
      
      // Add group indicator to page
      const groupIndicator = document.createElement('div');
      groupIndicator.id = 'group-indicator';
      groupIndicator.style.cssText = `
        position: fixed;
        top: 10px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(255, 255, 255, 0.1);
        backdrop-filter: blur(10px);
        padding: 10px 20px;
        border-radius: 20px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        z-index: 1000;
        display: flex;
        align-items: center;
        gap: 10px;
        box-shadow: 0 4px 15px rgba(0, 0, 0, 0.3);
      `;
      groupIndicator.innerHTML = `
        <span style="font-weight: 600; color: white;">${groupData.name}</span>
        <button onclick="leaveGroup()" style="
          background: rgba(239, 68, 68, 0.8);
          border: none;
          color: white;
          padding: 5px 12px;
          border-radius: 8px;
          cursor: pointer;
          font-size: 12px;
          font-weight: 600;
        ">← Back to Groups</button>
      `;
      document.body.appendChild(groupIndicator);
    }
  } catch (error) {
    console.error("Error loading group info:", error);
  }
}

// Leave group and go back to home
window.leaveGroup = function() {
  localStorage.removeItem('selectedGroupId');
  localStorage.removeItem('currentUnit');
  window.location.href = 'index.html';
};

// Modify the Firebase query to include groupId filter
// This function should be called after your Firebase initialization
function modifyPostsQuery(originalQuery) {
  if (!selectedGroupId) return originalQuery;
  
  // Add groupId filter to all queries
  // The modified queries will look like:
  // query(collection(db, "posts"), 
  //   where("groupId", "==", selectedGroupId),
  //   where("unitId", "==", currentUnit.id),
  //   ...other conditions
  // )
  return originalQuery;
}

// Override the post creation to include groupId
const originalAddDoc = window.addDoc || addDoc;
function addDocWithGroup(collectionRef, data) {
  if (collectionRef.path.includes('posts')) {
    data.groupId = selectedGroupId;
  }
  return originalAddDoc(collectionRef, data);
}

// Initialize on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', checkGroupSelection);
} else {
  checkGroupSelection();
}

/* 
 * INTEGRATION INSTRUCTIONS:
 * 
 * 1. In your existing script.js (or codeconnect-js.js), add this code at the TOP
 * 
 * 2. Modify your listenPosts() function to include the group filter:
 * 
 *    function listenPosts() {
 *      if (!currentUnit || !selectedGroupId) return;
 *      
 *      let q;
 *      if (currentUnit.isMentor && currentUnit.subtopicId) {
 *        q = query(
 *          collection(db, "posts"),
 *          where("groupId", "==", selectedGroupId),  // ADD THIS LINE
 *          where("unitId", "==", currentUnit.id),
 *          where("subtopicId", "==", currentUnit.subtopicId),
 *          orderBy("ts", "asc")
 *        );
 *      } else {
 *        q = query(
 *          collection(db, "posts"),
 *          where("groupId", "==", selectedGroupId),  // ADD THIS LINE
 *          where("unitId", "==", currentUnit.id),
 *          orderBy("ts", "asc")
 *        );
 *      }
 *      // ... rest of your code
 *    }
 * 
 * 3. Modify your postBtn.onclick to include groupId:
 * 
 *    postBtn.onclick = async () => {
 *      // ... existing validation code
 *      
 *      const newPost = {
 *        question: q,
 *        code: c,
 *        userName: currentUser.displayName,
 *        userEmail: currentUser.email,
 *        groupId: selectedGroupId,  // ADD THIS LINE
 *        unitId: currentUnit.id,
 *        ts: Date.now(),
 *        // ... rest of fields
 *      };
 *      
 *      // ... rest of code
 *    }
 * 
 * 4. Create a Firestore composite index for queries:
 *    - Collection: posts
 *    - Fields: groupId (Ascending), unitId (Ascending), ts (Ascending)
 *    - Fields: groupId (Ascending), unitId (Ascending), subtopicId (Ascending), ts (Ascending)
 */
const POSTS_PAGE_SIZE = 40;
const renderedPosts = new Set();
const unitPostsMap = new Map();
let unsubscribePosts = null;
let oldestLoadedTs = null;
let hasMoreOlderPosts = false;
let loadedOlderPages = false;
let isLoadingOlder = false;

function normalizeRawText(value) {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
}

function updateLoadOlderButton() {
  if (!loadOlderBtn) return;
  loadOlderBtn.style.display = hasMoreOlderPosts && !isSearching ? "inline-block" : "none";
  loadOlderBtn.disabled = isLoadingOlder;
  loadOlderBtn.textContent = isLoadingOlder ? "Loading older..." : "↑ Load older messages";
}

function clearPostsView() {
  postsDiv.innerHTML = "";
  renderedPosts.clear();
}

function stopPostsListener() {
  if (unsubscribePosts) {
    unsubscribePosts();
    unsubscribePosts = null;
  }
}

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  limitToLast,
  endBefore,
  setDoc,
  getDoc,
  where,
  arrayUnion,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

// Hide loading screen immediately once DOM is ready
function hideLoadingScreen() {
  const loadingScreen = document.getElementById('loading-screen');
  if (!loadingScreen || loadingScreen.classList.contains('hidden')) return;
  loadingScreen.classList.add('hidden');
  setTimeout(() => {
    loadingScreen.style.display = 'none';
  }, 300);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', hideLoadingScreen);
} else {
  hideLoadingScreen();
}

// Firebase Config
const firebaseConfig = {
  apiKey: "AIzaSyDejh5-fbyyAlWmD8t1qeDuPpKkhHorTl4",
  authDomain: "codeconnect-f6bab.firebaseapp.com",
  projectId: "codeconnect-f6bab",
  storageBucket: "codeconnect-f6bab.appspot.com",
  messagingSenderId: "406795026329",
  appId: "1:406795026329:web:ed828e51bac75c17ee9d08",
  measurementId: "G-HCXN6VTP12"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
    cacheSizeBytes: 15 * 1024 * 1024
  })
});

// Function to check if a user is admin
function checkAdminStatus(email) {
  const adminEmails = [
    "syamsksanand@gmail.com",
    "localtemples25@gmail.com",
    "reddynakodara@gmail.com"
  ];
  return adminEmails.includes(email);
}

// Toggle code textarea visibility
function toggleCodeBox() {
  const titleEl = document.getElementById("unitTitle");
  const codeBox = document.getElementById("code");
  if (!titleEl || !codeBox) return;

  const unitName = titleEl.textContent.trim().toLowerCase();
  if (unitName === "queries") {
    codeBox.style.display = "none";
  } else {
    codeBox.style.display = "block";
  }
}

// Elements
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const userInfo = document.getElementById("userInfo");
const unitsDiv = document.getElementById("units");
const postsDiv = document.getElementById("posts");
const addUnitBtn = document.getElementById("addUnitBtn");
const postBtn = document.getElementById("postBtn");
const qField = document.getElementById("question");
const cField = document.getElementById("code");
const unitTitle = document.getElementById("unitTitle");
const searchInput = document.getElementById("searchInput");
const loadOlderBtn = document.getElementById("loadOlderBtn");
const editPostModal = document.getElementById("editPostModal");
const editQuestionInput = document.getElementById("editQuestionInput");
const editCodeInput = document.getElementById("editCodeInput");
const closeEditModalBtn = document.getElementById("closeEditModalBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const saveEditBtn = document.getElementById("saveEditBtn");

let editingPostId = null;
let isSearching = false;

let currentUser = null;
let currentUnit = null;

// Save current unit selection to localStorage
function saveCurrentUnit() {
  if (currentUnit) {
    localStorage.setItem('currentUnit', JSON.stringify(currentUnit));
  }
}

// Load saved unit selection from localStorage
function loadSavedUnit() {
  const saved = localStorage.getItem('currentUnit');
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch (e) {
      return null;
    }
  }
  return null;
}

// Auth
loginBtn.onclick = async () => {
  try {
    const result = await signInWithPopup(auth, provider);
    currentUser = result.user;
  } catch (err) {
    alert(err.message);
  }
};

logoutBtn.onclick = async () => await signOut(auth);

onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUser = user;
    const firstLetter = user.displayName
      ? user.displayName.charAt(0).toUpperCase()
      : "?";

    const isAdmin = checkAdminStatus(user.email);

    userInfo.innerHTML = `
      <div class="user-profile">
        <div class="user-logo">${firstLetter}</div>
        <div>
          <b>${user.displayName}</b><br>
          <small>${user.email}</small><br>
          ${isAdmin ? "<span style='color:#10b981;font-weight:bold;'>Admin</span>" : ""}
        </div>
      </div>
    `;

    loginBtn.style.display = "none";
    logoutBtn.style.display = "block";
    
    // Load units and restore last selection
    loadUnits().then(() => {
      const savedUnit = loadSavedUnit();
      if (savedUnit) {
        restoreUnitSelection(savedUnit);
      }
    });
    
    toggleCodeBox();
    addUnitBtn.style.display = isAdmin ? "block" : "none";
  } else {
    currentUser = null;
    stopPostsListener();
    unitPostsMap.clear();
    oldestLoadedTs = null;
    hasMoreOlderPosts = false;
    loadedOlderPages = false;
    updateLoadOlderButton();
    clearPostsView();
    userInfo.innerHTML = "";
    loginBtn.style.display = "block";
    logoutBtn.style.display = "none";
    addUnitBtn.style.display = "none";
  }
});

// Load Units
async function loadUnits() {
  if (!selectedGroupId) {
    console.error("No group selected when loading units");
    return;
  }

  const snap = await getDocs(
    collection(db, "groups", selectedGroupId, "units")
  );

  unitsDiv.innerHTML = "";

  function getUnitPriority(name) {
    const n = (name || "").toLowerCase();

    if (n.includes("mentor")) return 1;
    if (n.includes("queries")) return 2;
    if (n.includes("code check")) return 3;
    if (n.includes("discussion form") || n.includes("discussion")) return 4;

    return 100;
  }

  const units = snap.docs.map(docu => {
    const data = docu.data();
    return {
      id: docu.id,
      name: data.name,
      raw: data,
      priority: getUnitPriority(data.name)
    };
  });

  units.sort((a, b) => {
    if (a.priority === b.priority) {
      return (a.name || "").localeCompare(b.name || "");
    }
    return a.priority - b.priority;
  });

  // Fetch all mentor unit subtopics in parallel for faster sidebar rendering
  const subtopicSnapshots = new Map();
  await Promise.all(
    units
      .filter(uObj => (uObj.raw.name || "").toLowerCase().includes("mentor"))
      .map(async (uObj) => {
        const subSnap = await getDocs(
          collection(db, "groups", selectedGroupId, "units", uObj.id, "subtopics")
        );
        subtopicSnapshots.set(uObj.id, subSnap);
      })
  );

  for (const uObj of units) {
    const docId = uObj.id;
    const u = uObj.raw;
    const unitDiv = document.createElement("div");

    const isMentor = (u.name || "").toLowerCase().includes("mentor");

    if (isMentor) {
      unitDiv.className = "unit has-subtopics";
      unitDiv.innerHTML = `
        ${u.name}
        <span class="dropdown-icon">▼</span>
      `;

      const subtopicsDiv = document.createElement("div");
      subtopicsDiv.className = "subtopics";
      subtopicsDiv.id = `subtopics-${docId}`;

      const subtopicsSnap = subtopicSnapshots.get(docId);

      subtopicsSnap.forEach(subDoc => {
        const subData = subDoc.data();
        const subDiv = document.createElement("div");
        subDiv.className = "subtopic";

        const isAdmin = currentUser && checkAdminStatus(currentUser.email);

        const nameSpan = document.createElement("span");
        nameSpan.className = "subtopic-name";
        nameSpan.textContent = subData.name;

        nameSpan.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          selectSubtopic(docId, u.name, subDoc.id, subData.name, subDiv);
        });

        subDiv.addEventListener('click', (e) => {
          if (e.target === subDiv || e.target === nameSpan) {
            e.stopPropagation();
            e.preventDefault();
            selectSubtopic(docId, u.name, subDoc.id, subData.name, subDiv);
          }
        });

        subDiv.appendChild(nameSpan);

        if (isAdmin) {
          const menuBtn = document.createElement("button");
          menuBtn.className = "subtopic-menu-btn";
          menuBtn.textContent = "⋮";
          menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            toggleSubtopicMenu(docId, subDoc.id);
          });

          const menuDropdown = document.createElement("div");
          menuDropdown.className = "subtopic-menu-dropdown";
          menuDropdown.id = `subtopic-menu-${docId}-${subDoc.id}`;

          const editBtn = document.createElement("button");
          editBtn.className = "subtopic-menu-item";
          editBtn.textContent = "✏️ Edit Name";
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            editSubtopic(docId, subDoc.id, subData.name);
          });

          menuDropdown.appendChild(editBtn);
          subDiv.appendChild(menuBtn);
          subDiv.appendChild(menuDropdown);
        }

        subtopicsDiv.appendChild(subDiv);
      });

      if (currentUser && checkAdminStatus(currentUser.email)) {
        const addTopicBtn = document.createElement("button");
        addTopicBtn.className = "add-topic-btn";
        addTopicBtn.textContent = "+ Add Topic";
        addTopicBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          addSubtopic(docId);
        });
        subtopicsDiv.appendChild(addTopicBtn);
      }

      unitDiv.appendChild(subtopicsDiv);

      unitDiv.addEventListener('click', (event) => {
        if (event.target.closest('.subtopics')) return;
        if (event.target === unitDiv || event.target.classList.contains('dropdown-icon')) {
          toggleSubtopics(docId);
        }
      });
    } else {
      unitDiv.className = "unit";
      unitDiv.textContent = u.name;
      unitDiv.addEventListener('click', (event) =>
        selectUnit(docId, u.name, event)
      );
    }

    unitsDiv.appendChild(unitDiv);
  }
}
// Toggle subtopics dropdown
function toggleSubtopics(unitId) {
  const subtopicsDiv = document.getElementById(`subtopics-${unitId}`);
  const parentUnit = subtopicsDiv.parentElement;
  const icon = parentUnit.querySelector('.dropdown-icon');
  
  subtopicsDiv.classList.toggle('open');
  if (icon) {
    icon.classList.toggle('open');
  }
}

// Toggle subtopic menu (admin only)
window.toggleSubtopicMenu = function(unitId, subtopicId) {
  const menu = document.getElementById(`subtopic-menu-${unitId}-${subtopicId}`);
  const allMenus = document.querySelectorAll('.subtopic-menu-dropdown');
  allMenus.forEach(m => {
    if (m.id !== `subtopic-menu-${unitId}-${subtopicId}`) {
      m.classList.remove('show');
    }
  });
  menu.classList.toggle('show');
};

// Edit subtopic name (admin only)
window.editSubtopic = async function(unitId, subtopicId, currentName) {
  if (!currentUser) return alert("Login first");

  const isAdmin = checkAdminStatus(currentUser.email);
  if (!isAdmin) return alert("Only admins can edit topics");

  const newName = prompt("Enter new topic name:", currentName);
  if (!newName || newName.trim() === "" || newName.trim() === currentName) return;

  if (!selectedGroupId) {
    alert("No group selected");
    return;
  }

  try {
    await updateDoc(
      doc(db, "groups", selectedGroupId, "units", unitId, "subtopics", subtopicId),
      { name: newName.trim() }
    );
    alert("Topic name updated successfully!");
    loadUnits();
  } catch (error) {
    alert("Error updating topic: " + error.message);
    console.error("Error updating topic:", error);
  }
};


// Add subtopic (admin only)
async function addSubtopic(unitId) {
  if (!currentUser) return alert("Login first");

  const isAdmin = checkAdminStatus(currentUser.email);
  if (!isAdmin) return alert("Only admins can add topics");

  if (!selectedGroupId) {
    alert("No group selected");
    return;
  }

  const name = prompt("Enter new topic name:");
  if (!name || name.trim() === "") return;

  try {
    await addDoc(
      collection(db, "groups", selectedGroupId, "units", unitId, "subtopics"),
      {
        name: name.trim(),
        createdAt: Date.now()
      }
    );
    alert("Topic added successfully!");
    loadUnits();
  } catch (error) {
    alert("Error adding topic: " + error.message);
    console.error("Error adding topic:", error);
  }
}


// Restore unit selection after page reload
async function restoreUnitSelection(savedUnit) {
  if (!savedUnit) return;
  
  console.log("Attempting to restore unit:", savedUnit);
  
  if (savedUnit.isMentor && savedUnit.subtopicId) {
    // Restore subtopic selection
    console.log("Restoring mentor subtopic:", savedUnit.subtopicName);
    const unitDiv = document.querySelector(`#subtopics-${savedUnit.id}`);
    if (unitDiv) {
      // Open the dropdown
      unitDiv.classList.add('open');
      const parentUnit = unitDiv.parentElement;
      const icon = parentUnit.querySelector('.dropdown-icon');
      if (icon) {
        icon.classList.add('open');
      }
      
      // Find and select the subtopic
      const subtopics = unitDiv.querySelectorAll('.subtopic');
      let found = false;
      subtopics.forEach(subDiv => {
        const nameSpan = subDiv.querySelector('.subtopic-name');
        if (nameSpan && nameSpan.textContent === savedUnit.subtopicName) {
          subDiv.classList.add('active');
          currentUnit = savedUnit;
          unitTitle.textContent = `${savedUnit.name} - ${savedUnit.subtopicName}`;
          toggleCodeBox();
          listenPosts();
          found = true;
          console.log("Subtopic restored and posts loading");
        }
      });
      
      if (!found) {
        console.log("Could not find subtopic:", savedUnit.subtopicName);
      }
    } else {
      console.log("Could not find subtopics container for unit:", savedUnit.id);
    }
  } else {
    // Restore regular unit selection
    console.log("Restoring regular unit:", savedUnit.name);
    const units = document.querySelectorAll('.unit');
    let found = false;
    units.forEach(unitDiv => {
      const unitText = unitDiv.textContent.replace('▼', '').trim();
      if (unitText === savedUnit.name) {
        unitDiv.classList.add('active');
        currentUnit = savedUnit;
        unitTitle.textContent = savedUnit.name;
        toggleCodeBox();
        listenPosts();
        found = true;
        console.log("Unit restored and posts loading");
      }
    });
    
    if (!found) {
      console.log("Could not find unit:", savedUnit.name);
    }
  }
}

// FIXED: Select subtopic with better element handling
function selectSubtopic(unitId, unitName, subtopicId, subtopicName, subtopicElement) {
  currentUnit = { 
    id: unitId, 
    name: unitName,
    subtopicId: subtopicId,
    subtopicName: subtopicName,
    isMentor: true
  };
  
  // Save selection to localStorage
  saveCurrentUnit();
  
  // Remove active from all units and subtopics
  document.querySelectorAll(".unit").forEach(u => u.classList.remove("active"));
  document.querySelectorAll(".subtopic").forEach(s => s.classList.remove("active"));
  
  // Highlight selected subtopic
  if (subtopicElement) {
    subtopicElement.classList.add("active");
  }
  
  isSearching = false;
  if (searchInput) searchInput.value = "";
  unitTitle.textContent = `${unitName} - ${subtopicName}`;
  clearPostsView();
  toggleCodeBox();
  listenPosts();
}

// Select Unit
function selectUnit(id, name, event) {
  currentUnit = { id, name };
  
  // Save selection to localStorage
  saveCurrentUnit();
  
  document.querySelectorAll(".unit").forEach(u => u.classList.remove("active"));
  const clicked = event && event.target ? event.target.closest(".unit") : null;
  if (clicked) clicked.classList.add("active");
  isSearching = false;
  if (searchInput) searchInput.value = "";
  unitTitle.textContent = name;
  clearPostsView();
  toggleCodeBox();
  listenPosts();
}

function buildCodeBlock(postId, rawCode) {
  const codeBlock = document.createElement("div");
  codeBlock.className = "code-block";

  const pre = document.createElement("pre");
  pre.id = `code-${postId}`;
  pre.textContent = rawCode;

  const copyBtn = document.createElement("button");
  copyBtn.className = "copy-btn";
  copyBtn.type = "button";
  copyBtn.dataset.action = "copy";
  copyBtn.dataset.postId = postId;
  copyBtn.textContent = "📋 Copy";

  codeBlock.appendChild(pre);
  codeBlock.appendChild(copyBtn);
  return codeBlock;
}

function updatePostCodeDOM(card, postId, rawCode) {
  const codeSlot = card.querySelector(`#code-slot-${postId}`);
  if (!codeSlot) return;

  const existingPre = codeSlot.querySelector(`#code-${postId}`);
  if (rawCode && existingPre && existingPre.textContent === rawCode) {
    return;
  }

  codeSlot.innerHTML = "";
  if (rawCode) {
    card.classList.add("with-code");
    card.classList.remove("question-only");
    codeSlot.appendChild(buildCodeBlock(postId, rawCode));
  } else {
    card.classList.remove("with-code");
    card.classList.add("question-only");
  }
}

function computeAvgRating(p) {
  const ratings = p && p.userRatings
    ? Object.values(p.userRatings)
    : (p && p.ratings ? p.ratings : []);
  return ratings.length
    ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)
    : "0.0";
}

function formatPostMeta(p, pendingWrite) {
  const base = `by ${p.userName || "Anonymous"} • ${new Date(p.ts).toLocaleString()}`;
  return pendingWrite ? `${base} • 🕒 Sending...` : base;
}

function renderCommentsIntoContainer(commentsContainer, toggleBtn, comments, forceRender = false) {
  if (toggleBtn) {
    toggleBtn.textContent = `💬 ${comments.length > 0 ? `${comments.length} Comments` : "Add Comment"}`;
  }
  if (!commentsContainer) return;

  const commentsList = commentsContainer.parentElement;
  const isVisible = commentsList && commentsList.classList.contains("visible");
  if (!forceRender && !isVisible) {
    return;
  }

  commentsContainer.innerHTML = "";
  const fragment = document.createDocumentFragment();
  comments.forEach((c) => {
    const commentDiv = document.createElement("div");
    commentDiv.className = "comment";
    const authorBold = document.createElement("b");
    authorBold.textContent = c.user || "Anonymous";
    commentDiv.appendChild(authorBold);
    commentDiv.appendChild(document.createTextNode(`: ${c.text || ""}`));
    fragment.appendChild(commentDiv);
  });
  commentsContainer.appendChild(fragment);
}

function insertCardInOrder(container, card, ts) {
  if (container === postsDiv) {
    const cards = postsDiv.children;
    for (let i = cards.length - 1; i >= 0; i--) {
      const siblingTs = Number(cards[i].dataset.ts || 0);
      if (siblingTs <= ts) {
        if (i === cards.length - 1) {
          postsDiv.appendChild(card);
        } else {
          postsDiv.insertBefore(card, cards[i + 1]);
        }
        return;
      }
    }
    postsDiv.insertBefore(card, postsDiv.firstChild);
    return;
  }
  container.appendChild(card);
}

function updatePostCard(id, p, pendingWrite = false) {
  const card = document.getElementById(`post-${id}`);
  if (!card) return;

  const rawQuestion = normalizeRawText(p.question);
  const rawCode = normalizeRawText(p.code);
  const ts = Number(p.ts || 0);
  card.dataset.ts = String(ts);

  const questionEl = card.querySelector(`#question-${id}`);
  if (questionEl && questionEl.textContent !== rawQuestion) {
    questionEl.textContent = rawQuestion;
  }

  updatePostCodeDOM(card, id, rawCode);

  const metaEl = card.querySelector(`#meta-${id}`);
  if (metaEl) {
    metaEl.textContent = formatPostMeta(p, pendingWrite);
  }

  const avgRating = computeAvgRating(p);
  const avgEl = card.querySelector(`#avg-${id}`);
  if (avgEl) avgEl.textContent = `(${avgRating})`;
  card.querySelectorAll(`#rating-${id} span`).forEach((s, i) => {
    s.classList.toggle("filled", i < Math.round(Number(avgRating)));
  });

  const comments = p.comments || [];
  const toggleBtn = card.querySelector(".comments-toggle");
  const commentsContainer = card.querySelector(`#comments-container-${id}`);
  renderCommentsIntoContainer(commentsContainer, toggleBtn, comments);
}

// Render Post (synchronous, lazy comment DOM, delegated events)
function renderPost(id, p, options = {}) {
  const { targetContainer = postsDiv, pendingWrite = false } = options;
  if (renderedPosts.has(id)) {
    updatePostCard(id, p, pendingWrite);
    return;
  }
  renderedPosts.add(id);

  const rawQuestion = normalizeRawText(p.question);
  const rawCode = normalizeRawText(p.code);
  const ts = Number(p.ts || 0);
  const avgRating = computeAvgRating(p);
  const comments = p.comments || [];
  const commentsCount = comments.length;
  const isOwnPost = currentUser && currentUser.email === p.userEmail;

  const card = document.createElement("div");
  card.className = "post-card";
  card.id = `post-${id}`;
  card.dataset.ts = String(ts);
  card.dataset.postId = id;

  card.innerHTML = `
    ${isOwnPost ? `
      <div class="post-menu">
        <button type="button" class="post-menu-btn" data-action="toggle-menu" data-post-id="${id}">⋮</button>
        <div class="post-menu-dropdown" id="post-menu-${id}">
          <button type="button" class="post-menu-item" data-action="edit" data-post-id="${id}">✏️ Edit</button>
          <button type="button" class="post-menu-item delete" data-action="delete" data-post-id="${id}">🗑️ Delete</button>
        </div>
      </div>
    ` : ''}
    <h3 id="question-${id}"></h3>
    <div class="code-slot" id="code-slot-${id}"></div>
    <div><small id="meta-${id}"></small></div>

    <div class="rating" id="rating-${id}">
      ${[1, 2, 3, 4, 5].map(n => 
        `<span data-star="${n}" data-post-id="${id}" class="${n <= Math.round(Number(avgRating)) ? 'filled' : ''}">⭐</span>`
      ).join("")}
      <small id="avg-${id}">(${avgRating})</small>
    </div>

    <div class="comments-section">
      <button type="button" class="comments-toggle" data-action="toggle-comments" data-post-id="${id}">
        💬 ${commentsCount > 0 ? `${commentsCount} Comments` : 'Add Comment'}
      </button>
      <div class="comments-list" id="comments-${id}">
        <div id="comments-container-${id}"></div>
        <div class="comment-input-section">
          <input class="comment-input-field" id="comment-input-${id}" data-post-id="${id}" placeholder="Add a comment...">
          <button type="button" data-action="add-comment" data-post-id="${id}">Send</button>
        </div>
      </div>
    </div>
  `;

  card.querySelector(`#question-${id}`).textContent = rawQuestion;
  updatePostCodeDOM(card, id, rawCode);
  card.querySelector(`#meta-${id}`).textContent = formatPostMeta(p, pendingWrite);

  insertCardInOrder(targetContainer, card, ts);
}

async function ratePost(postId, rating) {
  if (!currentUser) return alert("Login first");
  if (!rating || postId.startsWith("temp-")) return;

  const userEmail = currentUser.email;
  const cached = unitPostsMap.get(postId);
  const docRef = doc(db, "posts", postId);

  let userRatings = cached && cached.userRatings ? { ...cached.userRatings } : null;
  if (!userRatings) {
    const postSnap = await getDoc(docRef);
    const postData = postSnap.exists() ? postSnap.data() : {};
    userRatings = { ...(postData.userRatings || {}) };
  }

  if (userRatings[userEmail]) {
    alert("You've already rated this post!");
    return;
  }

  userRatings[userEmail] = rating;
  const allRatings = Object.values(userRatings);
  const newAvg = allRatings.reduce((a, b) => a + b, 0) / allRatings.length;

  const card = document.getElementById(`post-${postId}`);
  if (card) {
    const avgEl = card.querySelector(`#avg-${postId}`);
    if (avgEl) avgEl.textContent = `(${newAvg.toFixed(1)})`;
    card.querySelectorAll(`#rating-${postId} span`).forEach((s, i) => {
      s.classList.toggle("filled", i < rating);
    });
  }

  await updateDoc(docRef, { userRatings });
}

// Single delegated event listeners on postsDiv instead of per-card closures
postsDiv.addEventListener("click", (e) => {
  const starEl = e.target.closest("[data-star]");
  if (starEl) {
    ratePost(starEl.dataset.postId, parseInt(starEl.dataset.star, 10));
    return;
  }

  const actionEl = e.target.closest("[data-action]");
  if (!actionEl) return;

  const { action, postId } = actionEl.dataset;
  if (!postId) return;

  if (action === "copy") window.copyCode(postId);
  else if (action === "toggle-menu") window.togglePostMenu(postId);
  else if (action === "edit") window.editPost(postId);
  else if (action === "delete") window.deletePost(postId);
  else if (action === "toggle-comments") window.toggleComments(postId);
  else if (action === "add-comment") window.addComment(postId);
});

postsDiv.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && e.target.classList.contains("comment-input-field")) {
    e.preventDefault();
    const postId = e.target.dataset.postId;
    if (postId) window.addComment(postId);
  }
});

// Global functions
function fallbackCopyText(text) {
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  document.body.appendChild(helper);
  helper.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(helper);
  return ok;
}

window.copyCode = function(postId) {
  const codeElement = document.getElementById(`code-${postId}`);
  const cached = unitPostsMap.get(postId);
  const text = (cached && cached.code) || (codeElement ? codeElement.textContent : "");
  if (!text) return;

  const showCopied = () => {
    const btn = codeElement ? codeElement.nextElementSibling : null;
    if (!btn) return;
    const originalText = btn.textContent;
    btn.textContent = "✓ Copied!";
    setTimeout(() => btn.textContent = originalText, 2000);
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(showCopied).catch(() => {
      if (fallbackCopyText(text)) showCopied();
    });
  } else if (fallbackCopyText(text)) {
    showCopied();
  }
};

window.toggleComments = function(postId) {
  const commentsList = document.getElementById(`comments-${postId}`);
  if (!commentsList) return;
  const isOpening = !commentsList.classList.contains("visible");
  commentsList.classList.toggle("visible");

  if (isOpening) {
    const cached = unitPostsMap.get(postId);
    const commentsContainer = document.getElementById(`comments-container-${postId}`);
    const card = document.getElementById(`post-${postId}`);
    const toggleBtn = card ? card.querySelector(".comments-toggle") : null;
    renderCommentsIntoContainer(commentsContainer, toggleBtn, cached ? (cached.comments || []) : [], true);
  }
};

window.togglePostMenu = function(postId) {
  const menu = document.getElementById(`post-menu-${postId}`);
  const allMenus = document.querySelectorAll('.post-menu-dropdown');
  allMenus.forEach(m => {
    if (m.id !== `post-menu-${postId}`) {
      m.classList.remove('show');
    }
  });
  menu.classList.toggle('show');
};

function closeEditModal() {
  editingPostId = null;
  if (editPostModal) {
    editPostModal.classList.remove("show");
    editPostModal.setAttribute("aria-hidden", "true");
  }
}

if (closeEditModalBtn) closeEditModalBtn.onclick = closeEditModal;
if (cancelEditBtn) cancelEditBtn.onclick = closeEditModal;
if (editPostModal) {
  editPostModal.addEventListener("click", (e) => {
    if (e.target === editPostModal) closeEditModal();
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && editingPostId) closeEditModal();
});

if (saveEditBtn) {
  saveEditBtn.onclick = async () => {
    if (!editingPostId || !currentUser) return;
    const postId = editingPostId;
    const trimmedQuestion = normalizeRawText(editQuestionInput.value);
    const trimmedCode = normalizeRawText(editCodeInput.value);

    if (!trimmedQuestion && !trimmedCode) {
      alert("Enter a question or code");
      return;
    }

    try {
      const postRef = doc(db, "posts", postId);
      await updateDoc(postRef, {
        question: trimmedQuestion,
        code: trimmedCode,
        editedAt: Date.now()
      });

      const questionEl = document.getElementById(`question-${postId}`);
      if (questionEl) questionEl.textContent = trimmedQuestion;

      const card = document.getElementById(`post-${postId}`);
      if (card) updatePostCodeDOM(card, postId, trimmedCode);

      const menu = document.getElementById(`post-menu-${postId}`);
      if (menu) menu.classList.remove("show");

      closeEditModal();
      alert("Post updated successfully!");
    } catch (error) {
      alert("Error updating post: " + error.message);
    }
  };
}

window.editPost = async function(postId) {
  if (!currentUser) return alert("Login first");
  
  const postRef = doc(db, "posts", postId);
  const postSnap = await getDoc(postRef);
  
  if (!postSnap.exists()) return alert("Post not found");
  
  const postData = postSnap.data();
  
  if (postData.userEmail !== currentUser.email) {
    return alert("You can only edit your own posts");
  }

  editingPostId = postId;
  editQuestionInput.value = postData.question || "";
  editCodeInput.value = postData.code || "";
  editPostModal.classList.add("show");
  editPostModal.setAttribute("aria-hidden", "false");
  editCodeInput.focus();
};

window.deletePost = async function(postId) {
  if (!currentUser) return alert("Login first");
  
  const postRef = doc(db, "posts", postId);
  const postSnap = await getDoc(postRef);
  
  if (!postSnap.exists()) return alert("Post not found");
  
  const postData = postSnap.data();
  
  if (postData.userEmail !== currentUser.email) {
    return alert("You can only delete your own posts");
  }
  
  if (!confirm("Are you sure you want to delete this post?")) return;
  
  try {
    try {
      await deleteDoc(postRef);
    } catch (deleteErr) {
      if (deleteErr.code === "permission-denied") {
        await updateDoc(postRef, {
          deleted: true,
          question: "",
          code: "",
          comments: [],
          ratings: [],
          userRatings: {}
        });
      } else {
        throw deleteErr;
      }
    }
    unitPostsMap.delete(postId);
    removePostFromDOM(postId);
    alert("Post deleted successfully!");
  } catch (error) {
    alert("Error deleting post: " + error.message);
  }
};

window.addComment = async function(postId) {
  if (!currentUser) return alert("Login first");
  const input = document.getElementById(`comment-input-${postId}`);
  const text = input.value.trim();
  if (!text) return;

  const newComment = {
    user: currentUser.displayName,
    text: text,
    ts: Date.now()
  };

  input.value = "";

  try {
    await updateDoc(doc(db, "posts", postId), {
      comments: arrayUnion(newComment)
    });
  } catch (error) {
    if (!input.value) input.value = text;
    alert("Error adding comment: " + error.message);
  }
};

function renderPostsFromCache() {
  clearPostsView();
  const posts = Array.from(unitPostsMap.values()).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
  if (posts.length === 0) return;

  const fragment = document.createDocumentFragment();
  posts.forEach((p) => {
    renderPost(p.id, p, { targetContainer: fragment, pendingWrite: !!p._pendingWrite });
  });
  postsDiv.appendChild(fragment);
  postsDiv.scrollTop = postsDiv.scrollHeight;
}

function removePostFromDOM(docId) {
  const postCard = document.getElementById(`post-${docId}`);
  if (postCard) {
    postCard.remove();
  }
  renderedPosts.delete(docId);
}

function buildPostsBaseConstraints() {
  const constraints = [
    where("groupId", "==", selectedGroupId),
    where("unitId", "==", currentUnit.id)
  ];
  if (currentUnit.isMentor && currentUnit.subtopicId) {
    constraints.push(where("subtopicId", "==", currentUnit.subtopicId));
  }
  return constraints;
}

function toCompactPostRecord(docId, docData, pendingWrite) {
  const record = {
    id: docId,
    question: docData.question || "",
    code: docData.code || "",
    userName: docData.userName || "",
    userEmail: docData.userEmail || "",
    ts: docData.ts || 0,
    comments: docData.comments || [],
    userRatings: docData.userRatings || null,
    _pendingWrite: pendingWrite
  };
  if (!record.userRatings && docData.ratings && docData.ratings.length) {
    record.ratings = docData.ratings;
  }
  return record;
}

async function loadOlderPosts() {
  if (!currentUnit || !selectedGroupId || !hasMoreOlderPosts || isLoadingOlder || oldestLoadedTs === null) {
    return;
  }

  isLoadingOlder = true;
  updateLoadOlderButton();

  try {
    const olderQuery = query(
      collection(db, "posts"),
      ...buildPostsBaseConstraints(),
      orderBy("ts", "asc"),
      endBefore(oldestLoadedTs),
      limitToLast(POSTS_PAGE_SIZE)
    );
    const snap = await getDocs(olderQuery);

    if (snap.empty) {
      hasMoreOlderPosts = false;
      return;
    }

    loadedOlderPages = true;
    hasMoreOlderPosts = snap.docs.length === POSTS_PAGE_SIZE;
    oldestLoadedTs = snap.docs[0].data().ts ?? oldestLoadedTs;

    const prevScrollHeight = postsDiv.scrollHeight;
    const fragment = document.createDocumentFragment();
    snap.docs.forEach((docu) => {
      const docData = docu.data();
      const docId = docu.id;
      if (docData.isTemp || docData.deleted) return;
      unitPostsMap.set(docId, toCompactPostRecord(docId, docData, false));
      if (!isSearching && !renderedPosts.has(docId)) {
        renderPost(docId, docData, { targetContainer: fragment, pendingWrite: false });
      }
    });

    if (fragment.childNodes.length > 0) {
      postsDiv.insertBefore(fragment, postsDiv.firstChild);
      postsDiv.scrollTop = postsDiv.scrollHeight - prevScrollHeight;
    }
  } catch (error) {
    console.error("Error loading older posts:", error);
    alert("Error loading older posts: " + error.message);
  } finally {
    isLoadingOlder = false;
    updateLoadOlderButton();
  }
}

if (loadOlderBtn) {
  loadOlderBtn.addEventListener("click", loadOlderPosts);
}

// Listen for latest posts page (bounded memory & bandwidth)
function listenPosts() {
  if (!currentUnit) {
    console.log("No current unit selected");
    return;
  }

  if (!selectedGroupId) {
    console.log("No group selected");
    return;
  }

  stopPostsListener();
  unitPostsMap.clear();
  oldestLoadedTs = null;
  hasMoreOlderPosts = false;
  loadedOlderPages = false;
  updateLoadOlderButton();
  clearPostsView();

  const q = query(
    collection(db, "posts"),
    ...buildPostsBaseConstraints(),
    orderBy("ts", "asc"),
    limitToLast(POSTS_PAGE_SIZE)
  );

  unsubscribePosts = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
    const changes = snapshot.docChanges({ includeMetadataChanges: true });
    const isInitialBatch = renderedPosts.size === 0 && !isSearching;
    const fragment = isInitialBatch ? document.createDocumentFragment() : null;
    let shouldScrollToBottom = false;
    const hasAddedChange = changes.some((c) => c.type === "added");

    if (!loadedOlderPages && snapshot.docs.length > 0) {
      oldestLoadedTs = snapshot.docs[0].data().ts ?? null;
      hasMoreOlderPosts = snapshot.docs.length >= POSTS_PAGE_SIZE;
    } else if (snapshot.docs.length === 0) {
      hasMoreOlderPosts = false;
    }
    updateLoadOlderButton();

    changes.forEach((change) => {
      const docData = change.doc.data();
      const docId = change.doc.id;
      const pendingWrite = change.doc.metadata.hasPendingWrites;

      if (change.type === "removed") {
        // Ignore sliding-window eviction when user explicitly loaded older pages
        if (loadedOlderPages && hasAddedChange && change.oldIndex === 0) {
          return;
        }
        unitPostsMap.delete(docId);
        if (!isSearching) removePostFromDOM(docId);
        return;
      }

      if (docData.isTemp || docData.deleted) {
        unitPostsMap.delete(docId);
        if (!isSearching) removePostFromDOM(docId);
        return;
      }

      unitPostsMap.set(docId, toCompactPostRecord(docId, docData, pendingWrite));

      if (isSearching) return;

      if (change.type === "added") {
        if (fragment) {
          renderPost(docId, docData, { targetContainer: fragment, pendingWrite });
        } else {
          renderPost(docId, docData, { pendingWrite });
        }
        shouldScrollToBottom = true;
      } else if (change.type === "modified") {
        if (renderedPosts.has(docId)) {
          updatePostCard(docId, docData, pendingWrite);
        } else {
          renderPost(docId, docData, { targetContainer: fragment || postsDiv, pendingWrite });
          shouldScrollToBottom = true;
        }
      }
    });

    if (fragment && fragment.childNodes.length > 0) {
      postsDiv.appendChild(fragment);
    }
    if (shouldScrollToBottom && !isSearching) {
      postsDiv.scrollTop = postsDiv.scrollHeight;
    }
  }, (error) => {
    console.error("Error listening to posts:", error);
    alert("Error loading posts: " + error.message);
  });
}


// Add Unit
addUnitBtn.onclick = async () => {
  if (!currentUser) return alert("Login first");

  const isAdmin = checkAdminStatus(currentUser.email);
  if (!isAdmin) return alert("Only admins can add units");

  if (!selectedGroupId) {
    alert("No group selected");
    return;
  }
  const name = prompt("Enter new unit name:");
  if (!name || name.trim() === "") return;
  try {
    await addDoc(
      collection(db, "groups", selectedGroupId, "units"),
      { name: name.trim() }
    );
    alert("Unit added successfully!");
    loadUnits();
  } catch (error) {
    alert("Error adding unit: " + error.message);
    console.error("Error adding unit:", error);
  }
};


// Post Question (instant optimistic send via Firestore local cache + real-time push)
postBtn.onclick = () => {
  if (!currentUser) return alert("Login first");
  if (!currentUnit) return alert("Select a unit first");
  if (!selectedGroupId) return alert("Select a group first");

  const rawQInput = qField.value;
  const rawCInput = cField.value;
  const q = normalizeRawText(rawQInput);
  const c = normalizeRawText(rawCInput);
  if (!q && !c) return alert("Enter a question or code");

  const isAdmin = checkAdminStatus(currentUser.email);

  if (currentUnit.name.toLowerCase().includes("mentor") && !isAdmin) {
    alert("Only admins can send messages in this unit.");
    return;
  }

  const newPost = {
    question: q,
    code: c,
    userName: currentUser.displayName,
    userEmail: currentUser.email,
    groupId: selectedGroupId,
    unitId: currentUnit.id,
    ts: Date.now(),
    comments: []
  };

  if (currentUnit.isMentor && currentUnit.subtopicId) {
    newPost.subtopicId = currentUnit.subtopicId;
  }

  const postRef = doc(collection(db, "posts"));
  qField.value = "";
  cField.value = "";

  setDoc(postRef, newPost).catch((err) => {
    alert("Error posting: " + err.message);
    if (!qField.value) qField.value = rawQInput;
    if (!cField.value) cField.value = rawCInput;
  });
};

[qField, cField].forEach((field) => {
  if (!field) return;
  field.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      postBtn.click();
    }
  });
});


// Search (instant in-memory filter over active real-time unit cache)
searchInput.oninput = () => {
  const text = searchInput.value.toLowerCase().trim();

  if (!currentUnit) {
    alert("Select a unit first");
    return;
  }

  if (!selectedGroupId) {
    alert("Select a group first");
    return;
  }

  if (text === "") {
    isSearching = false;
    updateLoadOlderButton();
    renderPostsFromCache();
    return;
  }

  isSearching = true;
  updateLoadOlderButton();
  clearPostsView();

  const results = [];
  unitPostsMap.forEach((p) => {
    if (p.deleted) return;
    if (
      (p.question && p.question.toLowerCase().includes(text)) ||
      (p.userName && p.userName.toLowerCase().includes(text)) ||
      (p.code && p.code.toLowerCase().includes(text))
    ) {
      results.push(p);
    }
  });

  results.sort((a, b) => {
    const avgA = a.userRatings
      ? Object.values(a.userRatings).reduce((acc, val) => acc + val, 0) / Object.values(a.userRatings).length
      : 0;
    const avgB = b.userRatings
      ? Object.values(b.userRatings).reduce((acc, val) => acc + val, 0) / Object.values(b.userRatings).length
      : 0;
    return avgB - avgA;
  });

  if (results.length === 0) {
    postsDiv.innerHTML = "<p style='text-align:center;color:gray;'>No matching results found.</p>";
    return;
  }

  const fragment = document.createDocumentFragment();
  results.forEach((p) => {
    renderPost(p.id, p, { targetContainer: fragment, pendingWrite: !!p._pendingWrite });
  });
  postsDiv.appendChild(fragment);
};
