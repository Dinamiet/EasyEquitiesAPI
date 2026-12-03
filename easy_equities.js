const playwright = require('playwright');
const path = require('path');

const extractNumber = (currencyString) => {
	// Regular expression to find a floating-point number
	// It looks for:
	// - An optional minus sign at the beginning: -?
	// - One or more digits: \d+
	// - An optional decimal part: (\.\d+)?
	const floatRegex = /-?\.?\d+(\s+\d+)?(\.\d+)?/;

	const match = currencyString.match(floatRegex);

	if (match) {
		return parseFloat(match[0].replace(/\s/, ''));
	}

	return 0;
};

class EasyEquities {
	constructor(username, password) {
		this.authentication = { username: username, password: password };
		this.options = {
			headless: true,
			devtools: false,
		};
		this.browser = null;
		this.maxRetries = 3;
	}

	async Initialize() {
		if (this.browser === null) {
			try {
				this.browser = await playwright.firefox.launch(this.options);
				this.context = await this.browser.newContext();
			} catch (error) {
				console.error("Error initializing browser: " + error);
			}
		}
	}

	async Close() {
		if (this.context) {
			await this.context.close();
			this.context = null;
		}

		if (this.browser) {
			await this.browser.close();
			this.browser = null;
		}
	}

	async Login() {
		await this.Initialize();
		const page = await this.context.newPage();

		await page.goto('https://portfolio-overview.apps.easyequities.io/');

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				await page.locator("input#user-identifier-input").fill(this.authentication.username);
				await page.locator("button#continueButton").click();
				await page.locator("input#Password").fill(this.authentication.password);

				await page.locator("button#SignIn").click();

				try {
					await page.waitForURL(/.+portfolio-overview.+/);
				} catch {
					page.close();
					return false;
				}

				page.close();
				return true;
			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to get login after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}

	async SelectAccount(accountID) {
		await this.Initialize();
		const page = await this.context.newPage();

		await page.goto("https://platform.easyequities.io/AccountOverview");

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				await page.locator(`button[data-id='${accountID}']`).click();

				const selectedAccount = await page.locator(`span.ep-ao-intro__number-value`).evaluate(element => element.textContent);
				if (selectedAccount.includes(accountID))
					return page;

			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to select account for ${accountID} after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}

	async GetHoldings(accountID) {
		await this.Initialize();
		const page = await this.SelectAccount(accountID);

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				const holdings = [];

				await page.locator("table[class*='hold']").waitFor();
				const holdingRows = await page.locator("table[class*='hold'] > tbody[class*='item']").all();
				for (const tableDisplay of holdingRows) {
					// Expand for more information
					tableDisplay.click();

					const holding = tableDisplay.locator("span[class*='meta']");

					const holdingSymbol = await holding.evaluate(element => element.textContent);

					await holding.click();

					const holdingTableColumns = await tableDisplay.locator("td[class*='hold__value']").all();
					const holdingTableValues = await Promise.all(
						holdingTableColumns.map(row => row.locator('span').textContent())
					);
					const purchaseValue = holdingTableValues[0];
					const currentValue = holdingTableValues[1];

					await tableDisplay.locator("div[class*='stats'] > dd").first().waitFor({ state: 'attached' });
					const detailsTable = await tableDisplay.locator("div[class*='stats'] > dd").all();
					const tableValues = await Promise.all(
						detailsTable.map(row => row.textContent())
					);

					const info = {
						symbol: path.basename(holdingSymbol).split(' ')[0],
						purchaseValue: extractNumber(purchaseValue),
						currentValue: extractNumber(currentValue),
						shares: extractNumber(tableValues[0]) + extractNumber(tableValues[1]),
						avgPurchasePrice: extractNumber(tableValues[2]),
					};

					holdings.push(info);
				}

				page.close();
				return holdings;
			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to get holdings for ${accountID} after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}

	async GetBalance(accountID) {
		await this.Initialize();
		const page = await this.SelectAccount(accountID);

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				await page.locator(`div#account-overview-valuation[aria-busy='false']`).waitFor({ state: 'attached' });
				const availableFunds = await page.locator(`span[class*="funds-amount"]`).evaluate(element => element.textContent);

				page.close();
				return extractNumber(availableFunds);
			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to get balance of ${accountID} after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}

	async Buy(accountID, holding, amount) {
		await this.Initialize();
		const page = await this.SelectAccount(accountID);

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				await page.goto("https://platform.easyequities.io/ValueAllocation/Buy?contractCode=" + holding);

				await page.locator("input#js-value-amount").fill(amount.toString());

				await page.locator("span#tradeValueDisplay").waitFor({ state: 'visible' });

				await page.locator("button[data-bind*=performTradeOperation]").click();

				try {
					await page.waitForURL(/.+Buy|.+BuyInstruction/);
				}
				catch {
					page.close();
					return false;
				}

				page.close();
				return true;
			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to buy ${holding} after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}

	async Transfer(fromAccount, toAccount, fromAmount) {
		await this.Initialize();
		const page = await this.context.newPage();

		await page.goto("https://platform.easyequities.io/FundTransfer/Transfer");

		let retries = this.maxRetries;
		while (retries > 0) {
			try {
				await page.locator("select#SourceTrustAccountId option[value='" + fromAccount + "']").waitFor({ state: 'attached' });
				await page.locator("select#SourceTrustAccountId").selectOption(fromAccount, { force: true });

				await page.locator("select#DestinationTrustAccountId option[value='" + toAccount + "']").waitFor({ state: 'attached' });
				await page.locator("select#DestinationTrustAccountId").selectOption(toAccount, { force: true });

				await page.waitForLoadState('networkidle');

				await page.locator("input#TransferAmount").fill(fromAmount.toString());

				await page.locator("input#Agreements_0__Checked").click();

				await page.locator("button[type='submit']").click();

				try {
					await page.waitForURL(/.+FundTransfer.+successfully.+/);
				}
				catch {
					page.close();
					return false;
				}

				page.close();
				return true;
			} catch (error) {
				retries--;
				console.log("Something went wrong, retrying...");
				if (retries === 0)
					throw new Error(`Failed to get transfer ${fromAmount} from account ${fromAccount} to account ${toAccount} after ${this.maxRetries} retries: ${error.message}`);
			}
		}
	}
};

module.exports = EasyEquities;
