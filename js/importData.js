(function (root) {
  const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  function detectDelimiter(text) {
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const counts = [",", ";", "\t"].map((delimiter) => {
      let quoted = false;
      let count = 0;
      for (let i = 0; i < firstLine.length; i += 1) {
        if (firstLine[i] === '"') {
          if (quoted && firstLine[i + 1] === '"') i += 1;
          else quoted = !quoted;
        } else if (!quoted && firstLine[i] === delimiter) {
          count += 1;
        }
      }
      return count;
    });
    const max = Math.max(...counts);
    if (!max) throw new Error("Could not detect CSV columns. Check the file delimiter.");
    return [",", ";", "\t"][counts.indexOf(max)];
  }

  function parseRows(text) {
    const input = text.replace(/^\uFEFF/, "");
    const delimiter = detectDelimiter(input);
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;

    for (let i = 0; i < input.length; i += 1) {
      const char = input[i];
      if (char === '"') {
        if (quoted && input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (!quoted && char === delimiter) {
        row.push(cell.trim());
        cell = "";
      } else if (!quoted && (char === "\n" || char === "\r")) {
        if (char === "\r" && input[i + 1] === "\n") i += 1;
        row.push(cell.trim());
        if (row.some((value) => value !== "")) rows.push(row);
        row = [];
        cell = "";
      } else {
        cell += char;
      }
    }

    if (quoted) throw new Error("CSV contains an unclosed quoted field.");
    row.push(cell.trim());
    if (row.some((value) => value !== "")) rows.push(row);
    if (rows.length < 2) throw new Error("CSV must contain a header and at least one data row.");

    const headers = rows[0].map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ""));
    if (headers.some((header) => !header)) throw new Error("CSV contains an empty column header.");
    if (new Set(headers).size !== headers.length) throw new Error("CSV contains duplicate column headers.");
    return rows.slice(1).map((values, index) => {
      if (values.length !== headers.length) {
        throw new Error(`CSV row ${index + 2} has ${values.length} fields; expected ${headers.length}.`);
      }
      return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
    });
  }

  function findColumn(headers, candidates, requiredLabel) {
    const match = candidates.find((candidate) => headers.includes(candidate));
    if (!match) throw new Error(`Could not identify the ${requiredLabel} column from this CSV's headers.`);
    return match;
  }

  function readNumber(value, label, rowNumber) {
    const normalized = String(value).replace(/[,₹]/g, "").replace(/\bRs\.?\s*/gi, "").replace(/%/g, "").trim();
    const number = Number(normalized);
    if (!normalized || !Number.isFinite(number) || number < 0) {
      throw new Error(`Invalid ${label} on data row ${rowNumber}.`);
    }
    return number;
  }

  function parseBuildingRows(rows) {
    const headers = Object.keys(rows[0]);
    const nameKey = findColumn(headers, ["building", "buildingname", "name"], "building name");
    const annualKey = findColumn(headers, ["annualconsumptionkwh", "annualconsumption", "annualkwh"], "annual consumption");
    const categoryKey = headers.find((key) => key === "category");
    const shareKey = headers.find((key) => key === "share" || key === "sharepercent");
    const averageKey = headers.find((key) => key === "monthlyaveragekwh" || key === "monthlyaverage");
    const costKey = headers.find((key) => key === "estimatedmonthlycostrs" || key === "estimatedmonthlycost");
    const names = new Set();

    return rows.map((row, index) => {
      const rowNumber = index + 2;
      const name = row[nameKey].trim();
      if (!name) throw new Error(`Building name is missing on data row ${rowNumber}.`);
      if (names.has(name.toLowerCase())) throw new Error(`Duplicate building "${name}" in the building CSV.`);
      names.add(name.toLowerCase());
      const annualKwh = readNumber(row[annualKey], "annual consumption", rowNumber);
      const sharePercent = shareKey ? readNumber(row[shareKey], "building share", rowNumber) : null;
      if (sharePercent !== null && sharePercent > 100) {
        throw new Error(`Building share must be between 0 and 100 on data row ${rowNumber}.`);
      }
      return {
        name,
        category: categoryKey ? row[categoryKey] : "",
        annualKwh,
        sharePercent,
        monthlyAverageKwh: averageKey ? readNumber(row[averageKey], "monthly average", rowNumber) : annualKwh / 12,
        estimatedMonthlyCost: costKey ? readNumber(row[costKey], "estimated monthly cost", rowNumber) : null
      };
    });
  }

  function parseMonthlyRows(rows) {
    const headers = Object.keys(rows[0]);
    const monthKey = findColumn(headers, ["month", "monthname"], "month");
    const kwhKey = findColumn(headers, ["consumptionkwh", "consumption", "kwh", "energykwh"], "monthly consumption");
    const costKey = headers.find((key) => key === "estimatedcostrs" || key === "estimatedcost" || key === "costrs");
    const byMonth = new Set();

    const monthlyRows = rows.map((row, index) => {
      const rowNumber = index + 2;
      const monthValue = row[monthKey].trim().toLowerCase();
      const month = MONTHS.find((name) => name.toLowerCase() === monthValue) ||
        MONTHS.find((name) => name.slice(0, 3).toLowerCase() === monthValue);
      if (!month) throw new Error(`Unknown month "${row[monthKey]}" on data row ${rowNumber}.`);
      if (byMonth.has(month)) throw new Error(`Duplicate ${month} row in the monthly CSV.`);
      byMonth.add(month);
      return {
        month,
        monthNum: MONTHS.indexOf(month) + 1,
        consumptionKwh: readNumber(row[kwhKey], "monthly consumption", rowNumber),
        estimatedCost: costKey ? readNumber(row[costKey], "estimated cost", rowNumber) : null
      };
    }).sort((a, b) => a.monthNum - b.monthNum);
    if (monthlyRows.length !== MONTHS.length) {
      const missing = MONTHS.filter((month) => !byMonth.has(month));
      throw new Error(`Monthly CSV must include all 12 months. Missing: ${missing.join(", ")}.`);
    }
    return monthlyRows;
  }

  function parseFiles(files) {
    let buildings = null;
    let monthly = null;
    const names = [];

    files.forEach((file) => {
      const rows = parseRows(file.text);
      const headers = Object.keys(rows[0]);
      const isBuildingFile = headers.some((header) =>
        ["annualconsumptionkwh", "annualconsumption", "annualkwh"].includes(header)
      );
      const isMonthlyFile = headers.some((header) =>
        ["consumptionkwh", "consumption", "kwh", "energykwh"].includes(header)
      ) && headers.some((header) => ["month", "monthname"].includes(header));

      if (isBuildingFile && !isMonthlyFile && !buildings) {
        buildings = parseBuildingRows(rows);
      } else if (isMonthlyFile && !monthly) {
        monthly = parseMonthlyRows(rows);
      } else {
        throw new Error(`Could not identify "${file.name}" as a supported building or monthly CSV, or a duplicate file was selected.`);
      }
      names.push(file.name);
    });

    if (!buildings && !monthly) throw new Error("Select at least one supported CSV file.");

    const buildingTotalKwh = buildings
      ? buildings.reduce((sum, building) => sum + building.annualKwh, 0)
      : null;
    const monthlyTotalKwh = monthly
      ? monthly.reduce((sum, row) => sum + row.consumptionKwh, 0)
      : null;
    const costRatios = [];
    (monthly || []).forEach((row) => {
      if (row.estimatedCost !== null && row.consumptionKwh > 0) {
        costRatios.push(row.estimatedCost / row.consumptionKwh);
      }
    });
    (buildings || []).forEach((row) => {
      if (row.estimatedMonthlyCost !== null && row.monthlyAverageKwh > 0) {
        costRatios.push(row.estimatedMonthlyCost / row.monthlyAverageKwh);
      }
    });

    const totalsMatch = buildingTotalKwh === null || monthlyTotalKwh === null
      ? null
      : Math.abs(buildingTotalKwh - monthlyTotalKwh) <= 1;

    return {
      buildings,
      monthly,
      buildingTotalKwh,
      monthlyTotalKwh,
      totalsMatch,
      tariffPerKwh: costRatios.length
        ? costRatios.reduce((sum, ratio) => sum + ratio, 0) / costRatios.length
        : null,
      fileNames: names
    };
  }

  const api = { parseFiles };
  root.CampusEnergyImport = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
