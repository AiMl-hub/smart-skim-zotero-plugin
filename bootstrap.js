/* global Zotero, Services, SmartSkim */
var SmartSkim, SmartSkimCore, SmartSkimLLM;

function install() {}

async function startup({ id, version, rootURI }) {
  await Zotero.initializationPromise;
  Services.scriptloader.loadSubScript(rootURI + "content/core.js");
  Services.scriptloader.loadSubScript(rootURI + "content/llm.js");
  Services.scriptloader.loadSubScript(rootURI + "content/smartskim.js");
  Zotero.PreferencePanes.register({
    pluginID: id,
    src: rootURI + "content/prefs.xhtml",
    label: "Smart Skim",
    image: rootURI + "icon.svg",
  });
  SmartSkim.init({ id, version, rootURI });
  SmartSkim.addToAllWindows();
}

function onMainWindowLoad({ window }) { SmartSkim?.addToWindow(window); }
function onMainWindowUnload({ window }) { SmartSkim?.removeFromWindow(window); }

function shutdown() {
  SmartSkim?.removeFromAllWindows();
  SmartSkim = SmartSkimCore = SmartSkimLLM = undefined;
}

function uninstall() {}
