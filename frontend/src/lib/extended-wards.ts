// Outer BBMP wards (RR Nagar, Mahadevapura, Yelahanka) used for citizen report ward routing.
// Kept free of imports so Node scripts (e.g. scripts/db/seed.mjs) can load it directly.
export const EXTENDED_BBMP_WARDS: Array<{
  ward_number: number;
  name: string;
  zone: string;
  centroid: [number, number];
  polygon: [number, number][];
}> = [
  {
    ward_number: 160,
    name: "Rajarajeshwari Nagar (Pattanagere)",
    zone: "RR Nagar",
    centroid: [77.505, 12.923],
    polygon: [
      [77.482, 12.905],
      [77.530, 12.905],
      [77.530, 12.944],
      [77.482, 12.944],
    ],
  },
  {
    ward_number: 159,
    name: "Kengeri Satellite Town",
    zone: "RR Nagar",
    centroid: [77.482, 12.907],
    polygon: [
      [77.450, 12.885],
      [77.485, 12.885],
      [77.485, 12.930],
      [77.450, 12.930],
    ],
  },
  {
    ward_number: 150,
    name: "Bellandur Lake Corridor",
    zone: "Mahadevapura",
    centroid: [77.676, 12.926],
    polygon: [
      [77.655, 12.905],
      [77.705, 12.905],
      [77.705, 12.945],
      [77.655, 12.945],
    ],
  },
  {
    ward_number: 85,
    name: "Whitefield ITPL Zone",
    zone: "Mahadevapura",
    centroid: [77.749, 12.969],
    polygon: [
      [77.715, 12.948],
      [77.775, 12.948],
      [77.775, 12.995],
      [77.715, 12.995],
    ],
  },
  {
    ward_number: 1,
    name: "Yelahanka New Town",
    zone: "Yelahanka",
    centroid: [77.596, 13.100],
    polygon: [
      [77.560, 13.070],
      [77.630, 13.070],
      [77.630, 13.130],
      [77.560, 13.130],
    ],
  },
];
