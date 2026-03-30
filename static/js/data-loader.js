// data-loader.js — GitHub Raw first, GCS fallback
// Reads DATA_CONFIG injected by Hugo at build time (see head.html)

const { gcsBucket, githubDataRepo } = window.DATA_CONFIG || {};

async function loadFromGitHub(filename) {
  const url = `https://raw.githubusercontent.com/${githubDataRepo}/main/${filename}?t=${Date.now()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GitHub returned ${res.status} for ${filename}`);
  return res.json();
}

async function loadFromGCS(filename) {
  const url = `https://storage.googleapis.com/${gcsBucket}/${filename}?t=${Date.now()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GCS returned ${res.status} for ${filename}`);
  return res.json();
}

async function loadJsonData(filename) {
  try {
    return await loadFromGitHub(filename);
  } catch (e) {
    console.warn(`GitHub load failed for ${filename}: ${e.message}. Falling back to GCS.`);
  }
  return loadFromGCS(filename);
}
