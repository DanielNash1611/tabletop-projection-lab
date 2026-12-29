"use strict";

// Lantern Island. Coordinates are fractions of the board width and height.
// Stations are indexed from zero. An edge may include intermediate bends.
const stations = [
    {name:'Breakwater', uv:[.17,.52]},
    {name:'Kiln',       uv:[.30,.29]},
    {name:'Ridge',      uv:[.50,.16]},
    {name:'Observatory',uv:[.71,.27]},
    {name:'Lighthouse', uv:[.84,.52]},
    {name:'Shipyard',   uv:[.68,.73]},
    {name:'Mills',      uv:[.31,.74]},
    {name:'Junction',   uv:[.50,.48]},
    {name:'Market',     uv:[.50,.69]}
];
const connections = [
    [0,1,[.21,.37]], [1,2,[.39,.17]], [2,3,[.62,.18]], [3,4,[.80,.34]],
    [4,5,[.79,.68]], [5,8,[.58,.75]], [8,6,[.41,.76]], [6,0,[.21,.67]],
    [0,7,[.32,.46]], [7,4,[.69,.46]], [2,7], [7,8], [1,7], [7,3]
];
const demoPairs = [[0,4],[4,0],[2,8],[6,3],[5,1]];
const islandRoutes = [
    {name:'Summit',color:0,points:[0,1,2,3,4].map(i=>stations[i].uv)},
    {name:'Harbor',color:1,points:[6,8,5].map(i=>stations[i].uv)},
    {name:'Orchard',color:2,points:[1,7,4].map(i=>stations[i].uv)}
];

// Shoreline profiles use the 1000 by 660 simulation plane.
// West and east use [y,x], the southern inlet uses [x,y].
const coasts = [
    {id:0,points:[[60,42],[175,119],[311,85],[425,132],[538,195],[623,170]]},
    {id:1,points:[[60,944],[205,873],[306,924],[420,884],[510,805],[623,833]]},
    {id:2,points:[[33,623],[180,550],[325,570],[515,517],[660,559],[785,545],[967,623]]}
];
const ponds = [[80,510],[215,590],[300,390],[450,240],[605,400],[540,583],
               [730,585],[920,450],[943,320],[790,213],[490,103],[276,143]];
