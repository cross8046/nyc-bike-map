"""
Prepare web-ready GeoJSON for the NYC bike lane map.

Reads the raw downloads in data/raw/, keeps only the fields the map uses,
calculates derived fields, simplifies boundary shapes, and writes small
GeoJSON files to data/.

Run from the project root:
    pip install -r requirements.txt
    python scripts/prepare_data.py
"""

import json
from pathlib import Path

import geopandas as gpd
import pandas as pd
from shapely.ops import polylabel

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data"

WGS84 = "EPSG:4326"
# ~5 decimal places is about 1 m on the ground: plenty for a city-scale web map.
GEOJSON_OPTS = {"COORDINATE_PRECISION": 5, "RFC7946": "YES"}
# Simplification tolerance in degrees (~5 m). Boundaries look the same, files get much smaller.
SIMPLIFY_DEG = 0.00005

BORO_NAMES = {"1": "Manhattan", "2": "Bronx", "3": "Brooklyn", "4": "Queens", "5": "Staten Island"}
BORO_PREFIX = {"MN": "Manhattan", "BX": "Bronx", "BK": "Brooklyn", "QN": "Queens", "SI": "Staten Island"}

# Common neighborhood names for each community district (edit if you prefer other names).
CD_NEIGHBORHOODS = {
    "BK03": "Bedford-Stuyvesant",
    "BK04": "Bushwick",
    "BK05": "East New York & Cypress Hills",
    "BK12": "Borough Park",
    "BK14": "Flatbush & Midwood",
    "BK15": "Sheepshead Bay",
    "BK17": "East Flatbush",
    "QN03": "Jackson Heights",
    "QN04": "Elmhurst & Corona",
    "QN05": "Ridgewood & Maspeth",
}

# NYC DOT facility classes (field: facilitycl)
FACILITY_LABELS = {
    "I": "Protected / off-street path",
    "II": "Painted bike lane",
    "III": "Shared route",
    "L": "Link / connector",
}


def write(gdf, name):
    path = OUT / name
    gdf.to_file(path, driver="GeoJSON", layer_options=GEOJSON_OPTS, engine="pyogrio")
    print(f"  wrote {path.relative_to(ROOT)}  ({len(gdf):,} features, {path.stat().st_size / 1e6:.2f} MB)")


def simplify(gdf):
    gdf = gdf.copy()
    gdf["geometry"] = gdf.geometry.simplify(SIMPLIFY_DEG, preserve_topology=True)
    return gdf


def boroughs():
    gdf = gpd.read_file(RAW / "borough_boundaries.geojson").to_crs(WGS84)
    gdf = gdf[["borocode", "boroname", "geometry"]]
    write(simplify(gdf), "boroughs.geojson")


def community_districts():
    gdf = gpd.read_file(RAW / "community_districts.geojson").to_crs(WGS84)
    gdf["boro_cd"] = gdf["boro_cd"].astype(int)
    gdf["cd_num"] = gdf["boro_cd"] % 100
    gdf["borough"] = (gdf["boro_cd"] // 100).astype(str).map(BORO_NAMES)
    # Numbers above 18 are "joint interest areas" (large parks, airports), not residential districts.
    gdf["is_park_or_airport"] = gdf["cd_num"] > 18
    gdf["label"] = gdf.apply(
        lambda r: "" if r.is_park_or_airport else f"{r.borough} {r.cd_num}", axis=1
    )
    gdf = gdf[["boro_cd", "borough", "cd_num", "label", "is_park_or_airport", "geometry"]]
    write(simplify(gdf), "community_districts.geojson")

    # One label point per district, placed at the visual center of its largest piece
    # (the "pole of inaccessibility", which stays inside odd shapes where a centroid might not).
    labels = gdf[~gdf["is_park_or_airport"]].to_crs("EPSG:2263")
    largest = labels.geometry.apply(lambda g: max(getattr(g, "geoms", [g]), key=lambda part: part.area))
    labels = labels.set_geometry(largest.apply(lambda g: polylabel(g, tolerance=50)))
    labels = labels.to_crs(WGS84)[["boro_cd", "label", "geometry"]]
    write(labels, "community_district_labels.geojson")


def priority_areas(crash_points):
    gdf = gpd.read_file(RAW / "bicycle_priority_areas.geojson").to_crs(WGS84)
    out = gpd.GeoDataFrame(geometry=gdf.geometry, crs=WGS84)

    code = gdf["boro_cd_co"]
    out["cd_code"] = code
    out["borough"] = code.str[:2].map(BORO_PREFIX)
    out["cd_num"] = code.str[2:].astype(int)
    out["name"] = out["borough"] + " Community District " + out["cd_num"].astype(str)
    out["neighborhoods"] = code.map(CD_NEIGHBORHOODS).fillna("")

    # Census
    out["population"] = gdf["population_2020"].astype(int)
    out["median_age"] = gdf["median_age"].round(1)
    out["households"] = gdf["households_acs"].astype(int)
    out["median_hh_income"] = gdf["median_hh_income_est"].astype(int)
    # Share of households earning under $25k (sum of the four lowest ACS income bins)
    low_bins = ["hh_inc_under_10k", "hh_inc_10k_15k", "hh_inc_15k_20k", "hh_inc_20k_25k"]
    out["pct_hh_under_25k"] = (gdf[low_bins].sum(axis=1) / gdf["households_acs"] * 100).round(1)
    # Share of residents under 20 (kids and teens)
    out["pct_under_20"] = (
        (gdf["age_0_9"] + gdf["age_10_19"]) / gdf["population_2020"] * 100
    ).round(1)

    # Bike network
    out["street_mi"] = gdf["centerline length mi"].round(1)
    out["bike_lane_mi"] = gdf["total_mi"].round(1)
    # Bike lane length as a share of street centerline length
    out["pct_streets_bike_lanes"] = (gdf["pct_bl_str_2"] * 100).round(1)
    # Bike lane miles per 10,000 residents
    out["lane_mi_per_10k"] = (gdf["total_mi"] / gdf["population_2020"] * 10_000).round(2)
    # Mix of the bike network by facility class (shares of bike lane length)
    out["pct_lanes_class1"] = (gdf["pct_c1_bl_2"] * 100).round(1)
    out["pct_lanes_class2"] = (gdf["pct_c2_bl_2"] * 100).round(1)
    out["pct_lanes_class3"] = (gdf["pct_c3_bl_2"] * 100).round(1)
    out["pct_lanes_class4"] = (gdf["pct_c4_bl_2"] * 100).round(1)

    # Road safety: crashes inside each district (2014 onward; data covers Brooklyn & Queens)
    joined = gpd.sjoin(crash_points, out[["cd_code", "geometry"]], predicate="within")
    by = joined.groupby("cd_code")
    get = lambda series: out["cd_code"].map(series).fillna(0).astype(int)
    out["cyc_hurt"] = get(by["ci"].sum() + by["ck"].sum())       # cyclists injured or killed
    out["ped_hurt"] = get(by["pi"].sum() + by["pk"].sum())       # pedestrians injured or killed
    out["people_killed"] = get(by["pk"].sum() + by["ck"].sum() + by["mk"].sum())
    out["fatal_crashes"] = get(by["fatal"].sum())
    # Cyclists and pedestrians injured or killed per 10,000 residents, and per street mile
    vulnerable = out["cyc_hurt"] + out["ped_hurt"]
    out["cyc_ped_hurt_per_10k"] = (vulnerable / out["population"] * 10_000).round(1)
    out["cyc_ped_hurt_per_mi"] = (vulnerable / out["street_mi"]).round(1)

    write(out, "priority_areas.geojson")


def bike_routes():
    gdf = gpd.read_file(RAW / "bike_routes.geojson").to_crs(WGS84)
    gdf = gdf[gdf["status"] == "Current"].copy()
    # A few street segments are listed more than once with identical attributes; keep one.
    gdf = gdf.drop_duplicates(subset=["segmentid", "facilitycl", "bikedir"])

    out = gpd.GeoDataFrame(geometry=gdf.geometry, crs=WGS84)
    out["facilitycl"] = gdf["facilitycl"]
    out["class_label"] = gdf["facilitycl"].map(FACILITY_LABELS)
    out["street"] = gdf["street"].str.title()
    out["from_st"] = gdf["fromstreet"].fillna("").str.title()
    out["to_st"] = gdf["tostreet"].fillna("").str.title()
    # Facility type (e.g. "Protected", "Conventional Buffered"); fall back to the other direction
    out["facility"] = gdf["ft_facilit"].fillna(gdf["tf_facilit"]).fillna("")
    out["greenway"] = gdf["grnwy"].notna()
    out["year"] = pd.to_datetime(gdf["instdate"], errors="coerce").dt.year.astype("Int64")

    write(out, "bike_routes.geojson")
    return out


def crashes():
    """Crashes where a cyclist or pedestrian was injured or killed, plus every fatal crash."""
    counts = [
        "number_of_pedestrians_injured", "number_of_pedestrians_killed",
        "number_of_cyclist_injured", "number_of_cyclist_killed",
        "number_of_motorist_injured", "number_of_motorist_killed",
    ]
    cols = ["collision_id", "crash_date", "latitude", "longitude", "on_street_name",
            "cross_street_name", "off_street_name", "contributing_factor_vehicle_1",
            "vehicle_type_code1", "vehicle_type_code2", *counts]
    df = pd.read_csv(RAW / "crashes.csv", usecols=cols, low_memory=False)
    df[counts] = df[counts].fillna(0).astype(int)

    # Drop crashes with no usable location (blank, 0,0, or outside NYC)
    df = df[df["latitude"].between(40.45, 40.95) & df["longitude"].between(-74.3, -73.65)]

    ped = df["number_of_pedestrians_injured"] + df["number_of_pedestrians_killed"]
    cyc = df["number_of_cyclist_injured"] + df["number_of_cyclist_killed"]
    # Totals are recalculated from the pedestrian, cyclist and motorist counts.
    killed = df[["number_of_pedestrians_killed", "number_of_cyclist_killed", "number_of_motorist_killed"]].sum(axis=1)
    df = df[(ped > 0) | (cyc > 0) | (killed > 0)].copy()
    killed = killed.loc[df.index]

    def place(r):
        on, cross, off = (str(r[c]).strip().title() if pd.notna(r[c]) else ""
                          for c in ("on_street_name", "cross_street_name", "off_street_name"))
        if on and cross:
            return f"{on} & {cross}"
        return on or off or cross

    date = pd.to_datetime(df["crash_date"], errors="coerce")
    clean = lambda col: (df[col].fillna("").astype(str).str.strip()
                         .replace({"Unspecified": "", "Does Not Apply": "", "1": "", "80": ""}))

    # Repeated text (contributing factors, vehicle types) is stored once in a lookup list,
    # and each crash keeps only a number pointing into it. This shrinks the file a lot.
    factor = clean("contributing_factor_vehicle_1")
    veh1 = clean("vehicle_type_code1").str.title()
    veh2 = clean("vehicle_type_code2").str.title()
    lookup = sorted(set(factor) | set(veh1) | set(veh2))
    index = {text: i for i, text in enumerate(lookup)}

    out = gpd.GeoDataFrame(
        {
            "d": date.dt.strftime("%Y-%m-%d"),
            "loc": df.apply(place, axis=1),
            "fatal": (killed > 0).astype(int),
            "pi": df["number_of_pedestrians_injured"], "pk": df["number_of_pedestrians_killed"],
            "ci": df["number_of_cyclist_injured"], "ck": df["number_of_cyclist_killed"],
            "mi": df["number_of_motorist_injured"], "mk": df["number_of_motorist_killed"],
            "f": factor.map(index), "v1": veh1.map(index), "v2": veh2.map(index),
        },
        geometry=gpd.points_from_xy(df["longitude"], df["latitude"]),
        crs=WGS84,
    )
    out = out[out["d"].notna()]
    # Fatal crashes last, so they draw on top of injury crashes.
    out = out.sort_values(["fatal", "d"])

    # Compact GeoJSON, written by hand: short property names, and zero or blank values left out.
    #   d date · loc location · fatal 1 if anyone died
    #   pi/pk pedestrians injured/killed · ci/ck cyclists · mi/mk motorists
    #   f contributing factor (vehicle 1) · v1/v2 vehicle types (f, v1, v2 are positions in crash_lookup.json)
    empty = index.get("")
    features = []
    for row in out.itertuples(index=False):
        props = {"d": row.d, "loc": row.loc}
        for key in ("fatal", "pi", "pk", "ci", "ck", "mi", "mk"):
            if getattr(row, key):
                props[key] = int(getattr(row, key))
        for key in ("f", "v1", "v2"):
            if getattr(row, key) != empty:
                props[key] = int(getattr(row, key))
        features.append({
            "type": "Feature",
            "properties": props,
            "geometry": {"type": "Point", "coordinates": [round(row.geometry.x, 5), round(row.geometry.y, 5)]},
        })
    path = OUT / "crashes.geojson"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    (OUT / "crash_lookup.json").write_text(json.dumps(lookup))
    print(f"  wrote data/crashes.geojson  ({len(features):,} features, {path.stat().st_size / 1e6:.2f} MB)")
    return out


def summary(routes, crash_points):
    """Network totals for the side panel, measured in NY State Plane (feet) for accurate lengths."""
    feet = routes.to_crs("EPSG:2263").geometry.length
    miles = feet / 5280
    by_class = miles.groupby(routes["facilitycl"]).sum().round(1).to_dict()
    since_2014 = miles[routes["year"].fillna(0) >= 2014].sum()
    data = {
        "total_mi": round(float(miles.sum()), 1),
        "miles_by_class": {k: float(v) for k, v in by_class.items()},
        "miles_since_2014": round(float(since_2014), 1),
        "first_year": int(routes["year"].min()),
        "last_year": int(routes["year"].max()),
        # Miles of today's network installed in each year, by class, so the year slider can
        # show running totals. Lanes with no install date are listed under "undated".
        "miles_by_year": {
            cls: {
                str(int(y)): round(float(m), 2)
                for y, m in miles[(routes["facilitycl"] == cls) & routes["year"].notna()]
                .groupby(routes["year"]).sum().items()
            }
            for cls in sorted(routes["facilitycl"].unique())
        },
        # Crash counts per year, for the panel legend (crash data starts in 2014)
        "crashes_by_year": {
            kind: {str(int(y)): int(n) for y, n in group.groupby(group["d"].str[:4].astype(int)).size().items()}
            for kind, group in (("fatal", crash_points[crash_points["fatal"] == 1]),
                                ("injury", crash_points[crash_points["fatal"] == 0]))
        },
        "undated_mi": {
            cls: round(float(miles[(routes["facilitycl"] == cls) & routes["year"].isna()].sum()), 2)
            for cls in sorted(routes["facilitycl"].unique())
        },
    }
    (OUT / "summary.json").write_text(json.dumps(data, indent=2))
    print(f"  wrote data/summary.json  (total {data['total_mi']} mi)")


if __name__ == "__main__":
    print("Preparing data...")
    boroughs()
    community_districts()
    crash_points = crashes()
    priority_areas(crash_points)
    summary(bike_routes(), crash_points)
    print("Done.")
