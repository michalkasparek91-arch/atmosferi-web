/* One public gallery: homepage static images plus published CMS projects.
   Keep the existing static:img/... and cms:<full> identifiers so saved admin
   order and visibility apply without migrating or deleting any records. */
(function () {
  "use strict";
  var grid = document.getElementById("visualGallery");
  if (!grid || !window.fetch) return;
  var root = "https://paryiowezqlnffanxtnt.supabase.co";
  var key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcnlpb3dlenFsbmZmYW54dG50Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA4MzM3MzYsImV4cCI6MjA5NjQwOTczNn0.yyd-pRRXds1o8lU9mVWk21zu-5l_dcdxiBjDSKfKw5o";
  var prefix = "demos/atmosferi-viz/";
  var storage = root + "/storage/v1/object/public/visualization-portfolio/";
  function imageKey(el) {
    var full = el.getAttribute("data-full") || "";
    return el.dataset.galleryKey || "static:" + (full.indexOf(prefix) === 0 ? full.slice(prefix.length) : full);
  }
  function safePath(path, id) {
    return typeof path === "string" && path.indexOf(id + "/") === 0 &&
      /^[a-f0-9-]+\/[a-f0-9-]+-(full|thumb)\.(webp|jpg)$/.test(path);
  }
  function tile(project, image) {
    var el = document.createElement("button");
    el.type = "button";
    el.className = "un-viz-item";
    el.dataset.full = storage + image.full;
    el.dataset.galleryKey = "cms:" + image.full;
    el.dataset.cap = image.caption || project.title;
    el.dataset.meta = [project.location, project.category, project.project_year].filter(Boolean).join(" · ");
    el.dataset.project = "cms-" + project.id;
    el.dataset.projectTitle = project.title;
    el.dataset.projectNote = [project.description, project.credits].filter(Boolean).join("\n");
    el.setAttribute("aria-label", project.title);
    var img = document.createElement("img");
    img.src = storage + image.thumb;
    img.alt = image.alt || project.title;
    img.loading = "lazy"; img.decoding = "async";
    img.width = image.width; img.height = image.height;
    var thumbWidth = Math.max(1, Math.round(image.width * Math.min(1, 1000 / Math.max(image.width, image.height))));
    if (image.width > thumbWidth) {
      img.srcset = storage + image.thumb + " " + thumbWidth + "w, " + storage + image.full + " " + image.width + "w";
      img.sizes = "(max-width:760px) 50vw, (max-width:1100px) 66vw, 50vw";
    }
    var caption = document.createElement("span");
    caption.className = "un-viz-item__cap"; caption.textContent = project.title;
    el.appendChild(img); el.appendChild(caption);
    return el;
  }
  async function rows(table, query, size) {
    var result = [];
    for (var offset = 0; ; offset += size) {
      var response = await fetch(root + "/rest/v1/" + table + "?" + query + "&limit=" + size + "&offset=" + offset, {
        headers: { apikey: key, Authorization: "Bearer " + key },
        cache: "no-store",
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
      });
      if (!response.ok) throw new Error(table + " HTTP " + response.status);
      var page = await response.json();
      if (!Array.isArray(page)) throw new Error("Invalid " + table + " response");
      result = result.concat(page);
      if (page.length < size) return result;
    }
  }
  async function load() {
    // Do not publish uploaded images without knowing their saved visibility.
    var controls = await rows("visualization_gallery_controls", "select=image_key,hidden,sort_order&order=image_key", 1000);
    var projects = [];
    try {
      projects = await rows("visualization_projects", "select=id,title,location,project_year,category,description,credits,images&published=eq.true&order=created_at.desc,id.desc", 100);
    } catch (error) {
      console.warn("Uploaded projects unavailable; applying static gallery settings.", error.message);
    }
    var byKey = new Map(controls.map(function (c) { return [c.image_key, c]; }));
    var uploaded = [], seen = new Set();
    projects.forEach(function (project) {
      if (!/^[a-f0-9-]{36}$/.test(project.id) || !Array.isArray(project.images)) return;
      project.images.forEach(function (image) {
        if (!image || !safePath(image.full, project.id) || !safePath(image.thumb, project.id) ||
            !(image.width > 0 && image.height > 0) || seen.has(image.full)) return;
        seen.add(image.full);
        // Keep hidden items in the ordering calculation, just like the admin.
        uploaded.push(tile(project, image));
      });
    });
    var original = Array.from(grid.querySelectorAll(".un-viz-item")).filter(function (el) {
      return !el.dataset.galleryKey;
    });
    var ordered = uploaded.concat(original).map(function (el, i) {
      var control = byKey.get(imageKey(el));
      return { el: el, index: i, hidden: !!(control && control.hidden), order: control ? control.sort_order : i };
    }).sort(function (a, b) { return a.order - b.order || a.index - b.index; });
    var fragment = document.createDocumentFragment();
    ordered.forEach(function (item) { if (!item.hidden) fragment.appendChild(item.el); });
    grid.replaceChildren(fragment);
    window.dispatchEvent(new CustomEvent("atmosferi:portfolio-updated"));
  }
  load().catch(function (error) {
    console.warn("Gallery settings unavailable; showing the static gallery.", error.message);
  });
})();
