// Runs the Team tab search off the page thread: with a large inventory it takes
// several seconds, which would otherwise freeze the viewer.
importScripts('suggester.js');

self.onmessage = ({ data: { roster, tags, options } }) => {
  self.postMessage({
    grid: GBFSuggester.suggestGrid(roster, tags, options),
    team: GBFSuggester.suggestTeam(roster, tags, options),
  });
};
