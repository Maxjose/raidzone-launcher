// Keeps RaidZone web download links, latest launcher version and modpack catalog in sync
// with https://cdn.raidzone.online/launcher/latest.json (falling back to GitHub Releases API)
// and https://cdn.raidzone.online/catalog.json.
(function () {
  var LAUNCHER_JSON = "https://cdn.raidzone.online/launcher/latest.json";
  var CATALOG_JSON = "https://cdn.raidzone.online/catalog.json";
  var GITHUB_API = "https://api.github.com/repos/Maxjose/raidzone-launcher/releases/latest";
  var RELEASES_BASE = "https://github.com/Maxjose/raidzone-launcher/releases/download/";
  var RELEASES_PAGE = "https://github.com/Maxjose/raidzone-launcher/releases/latest";
  var VALID = /^\d+(?:\.\d+){0,3}(?:-[A-Za-z0-9._-]+)?$/;
  var BUST = "?v=" + Math.floor(Date.now() / 60000);

  if (!window.fetch) return;

  function setVersionText(v) {
    var els = document.querySelectorAll("[data-launcher-version]");
    for (var i = 0; i < els.length; i++) {
      els[i].textContent = "v" + v;
    }
  }

  function setHref(id, url) {
    var el = document.getElementById(id);
    if (el && url) el.href = url;
  }

  function applyVersion(v, platforms) {
    if (!VALID.test(v)) return;
    setVersionText(v);
    var p = platforms || {};
    var winUrl =
      (p["windows-x86_64-nsis"] && p["windows-x86_64-nsis"].url) ||
      (p["windows-x86_64"] && p["windows-x86_64"].url) ||
      RELEASES_BASE + "v" + v + "/RaidZone_" + v + "_x64-setup.exe";
    var macArmUrl = RELEASES_BASE + "v" + v + "/RaidZone_" + v + "_aarch64.dmg";
    var macIntelUrl = RELEASES_BASE + "v" + v + "/RaidZone_" + v + "_x64.dmg";

    setHref("downloadWinBtn", winUrl);
    setHref("downloadMacBtn", macArmUrl);
    setHref("downloadMacIntelLink", macIntelUrl);
  }

  // 1. Try CDN latest.json first; if not published yet, fall back to GitHub Releases API.
  fetch(LAUNCHER_JSON + BUST, { cache: "no-cache" })
    .then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    })
    .then(function (j) {
      var v = j && String(j.version).replace(/^v/i, "");
      if (!VALID.test(v)) throw new Error("invalid");
      applyVersion(v, j.platforms);
    })
    .catch(function () {
      fetch(GITHUB_API)
        .then(function (res) {
          if (!res.ok) throw new Error(res.status);
          return res.json();
        })
        .then(function (rel) {
          var v = rel && String(rel.tag_name || "").replace(/^v/i, "");
          if (!VALID.test(v)) return;
          setVersionText(v);
          var assets = (rel && rel.assets) || [];
          var win = assets.find(function (a) { return /x64-setup\.exe$/i.test(a.name); });
          var macArm = assets.find(function (a) { return /aarch64\.dmg$/i.test(a.name); });
          var macIntel = assets.find(function (a) { return /x64\.dmg$/i.test(a.name); });
          setHref("downloadWinBtn", win ? win.browser_download_url : RELEASES_PAGE);
          setHref("downloadMacBtn", macArm ? macArm.browser_download_url : RELEASES_PAGE);
          if (macIntel) setHref("downloadMacIntelLink", macIntel.browser_download_url);
        })
        .catch(function () {});
    });

  // 2. Render live modpacks on the home page if #modpacksGrid exists.
  var grid = document.getElementById("modpacksGrid");
  if (grid) {
    fetch(CATALOG_JSON + BUST, { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error(res.status);
        return res.json();
      })
      .then(function (cat) {
        var packs = (cat && cat.packs) || [];
        if (!packs.length) return;
        grid.innerHTML = packs
          .map(function (p) {
            var banner = p.bannerUrl
              ? '<img src="' + p.bannerUrl + '" alt="" loading="lazy" />'
              : "";
            var icon = p.iconUrl
              ? '<img class="pack-icon" src="' + p.iconUrl + '" alt="' + p.name + '" />'
              : "";
            var ver = p.latestVersion ? " · v" + p.latestVersion : "";
            return (
              '<article class="pack-card">' +
              '  <div class="pack-banner">' + banner + "</div>" +
              '  <div class="pack-body">' +
              '    <div class="pack-top">' +
                     icon +
              '      <div>' +
              '        <h3 class="pack-title">' + p.name + "</h3>" +
              '        <div class="pack-meta">MC ' + p.minecraft + " · " + p.loader + ver + "</div>" +
              "      </div>" +
              "    </div>" +
              '    <p class="pack-desc">' + p.tagline + "</p>" +
              '    <div><a class="btn btn-sm btn-primary" href="/launcher/">Jugar en RaidZone Launcher</a></div>' +
              "  </div>" +
              "</article>"
            );
          })
          .join("");
      })
      .catch(function () {});
  }
})();
