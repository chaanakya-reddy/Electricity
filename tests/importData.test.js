"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { parseFiles, prepareFiles } = require("../js/importData.js");

const buildingCsv = [
  "Building,Category,Share (%),Annual Consumption (kWh),Monthly Average (kWh),Estimated Monthly Cost (Rs)",
  "North Block,Academic,100,120,10,82.5"
].join("\n");

const monthlyCsv = [
  "Month,Consumption (kWh),Estimated Cost (Rs)",
  "January,10,82.5",
  "February,10,82.5",
  "March,10,82.5",
  "April,10,82.5",
  "May,10,82.5",
  "June,10,82.5",
  "July,10,82.5",
  "August,10,82.5",
  "September,10,82.5",
  "October,10,82.5",
  "November,10,82.5",
  "December,10,82.5"
].join("\n");

test("combines building and monthly totals without inventing per-building months", () => {
  const report = parseFiles([
    { name: "buildings.csv", text: buildingCsv },
    { name: "monthly.csv", text: monthlyCsv }
  ]);

  assert.equal(report.buildingTotalKwh, 120);
  assert.equal(report.monthlyTotalKwh, 120);
  assert.equal(report.totalsMatch, true);
  assert.equal(report.buildings.length, 1);
  assert.equal(report.monthly.length, 12);
  assert.equal(report.tariffPerKwh, 8.25);
});

test("accepts semicolon-delimited files and reports mismatched totals", () => {
  const report = parseFiles([
    { name: "buildings.csv", text: "Building;Annual kWh\nNorth Block;120" },
    {
      name: "monthly.csv",
      text: "Month;Consumption kWh\nJanuary;8\nFebruary;10\nMarch;10\nApril;10\nMay;10\nJune;10\nJuly;10\nAugust;10\nSeptember;10\nOctober;10\nNovember;10\nDecember;10"
    }
  ]);

  assert.equal(report.totalsMatch, false);
  assert.equal(report.monthlyTotalKwh, 118);
});

test("converts JSON record arrays into the same report data", async () => {
  const json = JSON.stringify({
    buildings: [{
      Building: "North Block",
      "Annual Consumption (kWh)": 120,
      "Monthly Average (kWh)": 10
    }],
    monthly: monthlyCsv.split("\n").slice(1).map((line) => {
      const [Month, consumption] = line.split(",");
      return { Month, "Consumption (kWh)": Number(consumption) };
    })
  });
  const sources = await prepareFiles([{
    name: "training.json",
    type: "application/json",
    text: async () => json
  }]);
  const report = parseFiles(sources);

  assert.equal(report.buildingTotalKwh, 120);
  assert.equal(report.monthlyTotalKwh, 120);
  assert.equal(report.totalsMatch, true);
});

test("rejects unknown months rather than silently dropping rows", () => {
  assert.throws(
    () => parseFiles([{ name: "monthly.csv", text: "Month,Consumption\nFunday,10" }]),
    /Unknown month "Funday"/
  );
});
