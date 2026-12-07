#!/usr/bin/env python3
"""Package a built Yellow Player frontend using verified Electron macOS ZIPs."""

import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
NAME = "Yellow Player"
BUNDLE_ID = "com.yellowplayer.desktop"
MACH_O = {bytes.fromhex(value) for value in ("cffaedfe", "feedfacf", "cafebabe", "cafebabf")}
VIDEO_TYPES = (
    ("MPEG-4 video", "public.mpeg-4", ("mp4",), None),
    ("M4V video", "com.apple.m4v-video", ("m4v",), None),
    ("QuickTime movie", "com.apple.quicktime-movie", ("mov",), None),
    ("Matroska video", "org.matroska.mkv", ("mkv",), "video/x-matroska"),
    ("WebM video", "org.webmproject.webm", ("webm",), "video/webm"),
    ("AVI video", "public.avi", ("avi",), None),
    ("MPEG video", "public.mpeg", ("mpeg", "mpg"), None),
)


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def runtime(archive, directory):
    run("/usr/bin/ditto", "-x", "-k", archive, directory)
    return directory / "Electron.app"


def runtime_files(bundle):
    return {
        path.relative_to(bundle) for path in bundle.rglob("*")
        if path.is_file() and not path.is_symlink() and "_CodeSignature" not in path.parts
    }


def universal_runtime(arm, intel):
    arm_files = runtime_files(arm)
    intel_files = runtime_files(intel)
    for relative in sorted(arm_files | intel_files):
        arm_file, intel_file = arm / relative, intel / relative
        if relative not in arm_files or relative not in intel_files:
            if not re.fullmatch(r"v8_context_snapshot\.(arm64|x86_64|x64)\.bin", relative.name):
                raise ValueError(f"Unexpected architecture-specific file: {relative}")
            if relative in intel_files:
                shutil.copy2(intel_file, arm_file)
            continue
        with arm_file.open("rb") as stream:
            header = stream.read(4)
        if header in MACH_O:
            merged = arm_file.with_name(arm_file.name + ".universal")
            run("/usr/bin/lipo", "-create", arm_file, intel_file, "-output", merged)
            merged.chmod(arm_file.stat().st_mode)
            merged.replace(arm_file)
        elif digest(arm_file) != digest(intel_file) and relative.name != "CodeResources":
            raise ValueError(f"Electron resources differ by architecture: {relative}")
    return arm


def write_plist(path, values):
    path.write_bytes(plistlib.dumps(values, sort_keys=False))


def make_icon(resources, directory):
    iconset = directory / "YellowPlayer.iconset"
    iconset.mkdir()
    svg = (ROOT / "public/icon.svg").read_text().replace("<svg ", '<svg width="1024" height="1024" ', 1)
    icon_svg = directory / "icon.svg"
    icon_svg.write_text(svg)
    raster = directory / "icon.png"
    silent = {"stdout": subprocess.DEVNULL}
    run("/usr/bin/sips", "-s", "format", "png", icon_svg, "--out", raster, **silent)
    for size in (16, 32, 128, 256, 512):
        for scale, suffix in ((1, ""), (2, "@2x")):
            pixels = str(size * scale)
            run("/usr/bin/sips", "-z", pixels, pixels, raster, "--out",
                iconset / f"icon_{size}x{size}{suffix}.png", **silent)
    run("/usr/bin/iconutil", "-c", "icns", iconset, "-o", resources / "YellowPlayer.icns")


def seed_web_preferences(index, preferences):
    settings = json.loads(preferences.read_text())
    allowed_keys = {"yellow-settings", "yellow-video-appearance"}
    if not isinstance(settings, dict) or not settings or any(
        key not in allowed_keys or not isinstance(value, dict) for key, value in settings.items()
    ):
        raise ValueError("Expected player preferences keyed by yellow-settings or yellow-video-appearance")
    payload = json.dumps(settings, sort_keys=True, ensure_ascii=True, allow_nan=False)
    revision = hashlib.sha256(payload.encode()).hexdigest()
    index.with_name("web-preferences.js").write_text(f"""(() => {{
  const marker = 'yellow-desktop-web-preferences';
  if (localStorage.getItem(marker) === '{revision}') return;
  for (const [key, settings] of Object.entries({payload})) {{
    let existing;
    try {{
      existing = JSON.parse(localStorage.getItem(key) || '{{}}');
    }} catch {{
      existing = {{}};
    }}
    localStorage.setItem(key, JSON.stringify({{ ...existing, ...settings }}));
  }}
  localStorage.setItem(marker, '{revision}');
}})();
""")
    index.write_text(index.read_text().replace(
        "</head>", '<script src="./web-preferences.js"></script></head>', 1))


def configure_bundle(bundle, directory, runtime_directory, version, preferences):
    contents = bundle / "Contents"
    resources = contents / "Resources"
    framework_app = resources / "app"
    (framework_app / "desktop").mkdir(parents=True)
    shutil.copy2(ROOT / "desktop/main.cjs", framework_app / "desktop/main.cjs")
    shutil.copytree(ROOT / "dist", framework_app / "dist")
    shutil.copy2(ROOT / "LICENSE", framework_app / "LICENSE")
    shutil.copy2(ROOT / "THIRD_PARTY_NOTICES.md", framework_app / "THIRD_PARTY_NOTICES.md")
    shutil.copy2(runtime_directory / "LICENSE", resources / "Electron-LICENSE.txt")
    shutil.copy2(runtime_directory / "LICENSES.chromium.html", resources / "LICENSES.chromium.html")
    (framework_app / "package.json").write_text(json.dumps({
        "name": "yellow-player", "productName": NAME, "version": version, "main": "desktop/main.cjs",
    }))
    index = framework_app / "dist/index.html"
    index.write_text(re.sub(r"<!-- Cloudflare Web Analytics -->.*?<!-- End Cloudflare Web Analytics -->",
                            "", index.read_text(), count=1, flags=re.DOTALL))
    if preferences:
        seed_web_preferences(index, preferences)
    (resources / "default_app.asar").unlink(missing_ok=True)
    make_icon(resources, directory)

    plist = contents / "Info.plist"
    config = plistlib.loads(plist.read_bytes())
    config.update({
        "CFBundleIdentifier": BUNDLE_ID,
        "CFBundleName": NAME,
        "CFBundleDisplayName": NAME,
        "CFBundleShortVersionString": version,
        "CFBundleVersion": version,
        "CFBundleIconFile": "YellowPlayer.icns",
        "LSApplicationCategoryType": "public.app-category.video",
        "CFBundleDocumentTypes": [{
            "CFBundleTypeName": label,
            "CFBundleTypeExtensions": list(extensions),
            "CFBundleTypeRole": "Viewer",
            "LSHandlerRank": "Alternate",
            "LSItemContentTypes": [type_id],
        } for label, type_id, extensions, _ in VIDEO_TYPES],
        "UTImportedTypeDeclarations": [{
            "UTTypeIdentifier": type_id,
            "UTTypeDescription": label,
            "UTTypeConformsTo": ["public.movie"],
            "UTTypeTagSpecification": {"public.filename-extension": list(extensions), "public.mime-type": [mime]},
        } for label, type_id, extensions, mime in VIDEO_TYPES if mime],
    })
    config.pop("ElectronAsarIntegrity", None)
    write_plist(plist, config)
    for helper in (contents / "Frameworks").glob("*.app"):
        helper_plist = helper / "Contents/Info.plist"
        helper_config = plistlib.loads(helper_plist.read_bytes())
        helper_config["CFBundleIdentifier"] = helper_config["CFBundleIdentifier"].replace(
            "com.github.Electron", BUNDLE_ID, 1)
        write_plist(helper_plist, helper_config)
    run("/usr/bin/codesign", "--force", "--deep", "--sign", "-", bundle)
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", bundle)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arm64", type=Path, required=True)
    parser.add_argument("--x64", type=Path)
    parser.add_argument("--staging", type=Path, required=True)
    parser.add_argument("--dmg", type=Path, required=True)
    parser.add_argument("--web-preferences", type=Path, help="Local web preferences to apply once on launch")
    args = parser.parse_args()
    version = json.loads((ROOT / "package.json").read_text())["version"]
    args.staging.mkdir(parents=True, exist_ok=True)
    image_root = args.staging / "image"
    image_root.mkdir()
    with tempfile.TemporaryDirectory(dir=args.staging) as directory:
        temporary = Path(directory)
        runtime_directory = temporary / "arm"
        build = runtime(args.arm64, runtime_directory)
        if args.x64:
            build = universal_runtime(build, runtime(args.x64, temporary / "intel"))
        app = build.rename(image_root / (NAME + ".app"))
        configure_bundle(app, temporary, runtime_directory, version, args.web_preferences)
    (image_root / "Applications").symlink_to("/Applications", target_is_directory=True)
    run("/usr/bin/hdiutil", "create", "-volname", NAME, "-srcfolder", image_root,
        "-format", "UDZO", "-fs", "HFS+", "-ov", args.dmg)
    run("/usr/bin/hdiutil", "verify", args.dmg)


if __name__ == "__main__":
    main()
