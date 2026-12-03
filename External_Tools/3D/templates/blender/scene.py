"""Cena 3D parametrizada para o Blender em modo background (sem interface).

Executado por: vw 3d render <s> <e> <cena>  →  blender -b --factory-startup -P scene.py -- <project.json> <pasta_frames>
O project.json (em Production/<cena>_3d/) descreve tudo; este script é uma base: o Claude pode editá-lo por cena.

project.json (campos usados aqui):
  width, height, fps, duration, engine ("EEVEE"|"CYCLES"), samples, background [r,g,b],
  objects: [{type: cube|sphere|cylinder|cone|torus|plane|text|import, name, location, rotation (graus), scale,
             color [r,g,b], metallic, roughness, emission, text, file (glb/gltf/fbx/obj/blend relativo ao projeto),
             keyframes: [{t, location?, rotation?, scale?}]}],
  camera: {lens, keyframes: [{t, location, target}]},
  lights: [{type: AREA|SUN|POINT|SPOT, location, energy, color, size, target}]
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1 :]
PROJECT, OUTDIR = argv[0], argv[1]
P = json.load(open(PROJECT, encoding="utf-8"))
BASE = os.path.dirname(PROJECT)
FPS = int(P.get("fps", 30))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.resolution_x = int(P.get("width", 1080))
sc.render.resolution_y = int(P.get("height", 1920))
sc.render.resolution_percentage = int(P.get("resolution_percentage", 100))
sc.render.fps = FPS
sc.frame_start = 1
sc.frame_end = max(1, int(round(float(P.get("duration", 3)) * FPS)))
eng = P.get("engine", "EEVEE").upper()
if eng == "CYCLES":
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = int(P.get("samples", 64))
    sc.cycles.use_denoising = True
else:
    for name in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            sc.render.engine = name
            break
        except TypeError:
            continue
    try:
        sc.eevee.taa_render_samples = int(P.get("samples", 32))
    except AttributeError:
        pass
sc.render.image_settings.file_format = "PNG"
sc.render.filepath = os.path.join(OUTDIR, "frame_")
sc.view_settings.view_transform = P.get("view_transform", "AgX") if "AgX" in [i.identifier for i in sc.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"

world = bpy.data.worlds.new("World")
sc.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bgc = P.get("background", [0.02, 0.02, 0.03])
bg.inputs[0].default_value = (*bgc, 1)
bg.inputs[1].default_value = float(P.get("world_strength", 1.0))


def frame_of(t):
    return 1 + int(round(float(t) * FPS))


def material(o):
    m = bpy.data.materials.new(o.get("name", "mat"))
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    col = o.get("color", [0.8, 0.8, 0.8])
    b.inputs["Base Color"].default_value = (*col, 1)
    b.inputs["Metallic"].default_value = float(o.get("metallic", 0))
    b.inputs["Roughness"].default_value = float(o.get("roughness", 0.5))
    if o.get("emission"):
        key = "Emission Color" if "Emission Color" in b.inputs else "Emission"
        b.inputs[key].default_value = (*col, 1)
        b.inputs["Emission Strength"].default_value = float(o["emission"])
    return m


def look_at(obj, target):
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def keyframes(obj, kfs, target_key=None):
    for k in kfs or []:
        f = frame_of(k["t"])
        if "location" in k:
            obj.location = k["location"]
            obj.keyframe_insert("location", frame=f)
        if target_key and target_key in k:
            look_at(obj, k[target_key])
            obj.keyframe_insert("rotation_euler", frame=f)
        if "rotation" in k:
            obj.rotation_euler = [math.radians(a) for a in k["rotation"]]
            obj.keyframe_insert("rotation_euler", frame=f)
        if "scale" in k:
            obj.scale = k["scale"] if isinstance(k["scale"], list) else [k["scale"]] * 3
            obj.keyframe_insert("scale", frame=f)
    # Suaviza (Bezier com easing) — movimentos de câmera sem trancos.
    if obj.animation_data and obj.animation_data.action:
        act = obj.animation_data.action
        curves = getattr(act, "fcurves", None)
        if curves is None:  # Blender 5: ações em camadas
            curves = [fc for layer in act.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]
        for fc in curves:
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"
                kp.easing = "AUTO"


ADD = {
    "cube": lambda: bpy.ops.mesh.primitive_cube_add(),
    "sphere": lambda: bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32),
    "cylinder": lambda: bpy.ops.mesh.primitive_cylinder_add(vertices=64),
    "cone": lambda: bpy.ops.mesh.primitive_cone_add(vertices=64),
    "torus": lambda: bpy.ops.mesh.primitive_torus_add(major_segments=96, minor_segments=32),
    "plane": lambda: bpy.ops.mesh.primitive_plane_add(),
}

for o in P.get("objects", []):
    t = o.get("type", "cube")
    if t == "import":
        f = os.path.join(BASE, o["file"])
        ext = os.path.splitext(f)[1].lower()
        before = set(bpy.data.objects)
        if ext in (".glb", ".gltf"):
            bpy.ops.import_scene.gltf(filepath=f)
        elif ext == ".fbx":
            bpy.ops.import_scene.fbx(filepath=f)
        elif ext == ".obj":
            bpy.ops.wm.obj_import(filepath=f)
        elif ext == ".blend":
            with bpy.data.libraries.load(f, link=False) as (src, dst):
                dst.objects = src.objects
            for ob in dst.objects:
                sc.collection.objects.link(ob)
        new = [x for x in bpy.data.objects if x not in before]
        root = bpy.data.objects.new(o.get("name", "asset"), None)
        sc.collection.objects.link(root)
        for x in new:
            if x.parent is None:
                x.parent = root
        obj = root
    elif t == "text":
        bpy.ops.object.text_add()
        obj = bpy.context.object
        obj.data.body = o.get("text", "Texto")
        obj.data.extrude = float(o.get("extrude", 0.05))
        obj.data.align_x = "CENTER"
        obj.data.align_y = "CENTER"
        obj.data.materials.append(material(o))
    else:
        ADD[t]()
        obj = bpy.context.object
        if t != "plane":
            bpy.ops.object.shade_smooth()
        obj.data.materials.append(material(o))
    obj.name = o.get("name", obj.name)
    obj.location = o.get("location", [0, 0, 0])
    obj.rotation_euler = [math.radians(a) for a in o.get("rotation", [0, 0, 0])]
    s = o.get("scale", 1)
    obj.scale = s if isinstance(s, list) else [s] * 3
    keyframes(obj, o.get("keyframes"))

for i, li in enumerate(P.get("lights", [{"type": "AREA", "location": [3, -3, 5], "energy": 800, "size": 4, "target": [0, 0, 0]}])):
    ld = bpy.data.lights.new(f"light_{i}", li.get("type", "AREA"))
    ld.energy = float(li.get("energy", 500))
    ld.color = li.get("color", [1, 1, 1])
    if hasattr(ld, "size"):
        ld.size = float(li.get("size", 2))
    lo = bpy.data.objects.new(f"light_{i}", ld)
    sc.collection.objects.link(lo)
    lo.location = li.get("location", [3, -3, 5])
    look_at(lo, li.get("target", [0, 0, 0]))

cam_cfg = P.get("camera", {})
cd = bpy.data.cameras.new("camera")
cd.lens = float(cam_cfg.get("lens", 35))
cam = bpy.data.objects.new("camera", cd)
sc.collection.objects.link(cam)
sc.camera = cam
kfs = cam_cfg.get("keyframes") or [{"t": 0, "location": [0, -8, 2], "target": [0, 0, 0.5]}]
cam.location = kfs[0]["location"]
look_at(cam, kfs[0].get("target", [0, 0, 0]))
keyframes(cam, kfs, target_key="target")

os.makedirs(OUTDIR, exist_ok=True)
bpy.ops.render.render(animation=True)
print(json.dumps({"ok": True, "frames": sc.frame_end, "engine": sc.render.engine}))
