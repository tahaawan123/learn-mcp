-- Step 05 Migration 001: Raw flat sales spreadsheet in staging (unnormalized)
-- Demonstrates update, insert, delete, and multi-product cell anomalies.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
	row_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL,
	order_date DATE NOT NULL,
	order_status TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	customer_name TEXT NOT NULL,
	customer_email TEXT NOT NULL,
	customer_city TEXT NOT NULL,
	product_id TEXT NOT NULL,
	product_name TEXT NOT NULL,
	category_name TEXT NOT NULL,
	quantity TEXT NOT NULL,
	unit_price NUMERIC(10, 2) NOT NULL,
	line_total NUMERIC(10, 2) NOT NULL
);

INSERT INTO staging.flat_sales (
	org_id, order_id, line_no, order_date, order_status,
	customer_id, customer_name, customer_email, customer_city,
	product_id, product_name, category_name, quantity, unit_price, line_total
)
SELECT * FROM (
	VALUES
	('demo-stockroom', 'ord-2025-01', 1, DATE '2025-12-10', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', 'prod-scanner', 'Wireless Barcode Scanner', 'Hardware', '4', 85.00, 340.00),
	('demo-stockroom', 'ord-2025-01', 2, DATE '2025-12-10', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', 'prod-printer', 'Thermal Printer', 'Hardware', '2', 195.00, 390.00),
	('demo-stockroom', 'ord-2026-01', 1, DATE '2026-01-14', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-labels', 'Barcode Labels (Roll 1000)', 'Consumables', '12', 18.00, 216.00),
	('demo-stockroom', 'ord-2026-02', 1, DATE '2026-02-05', 'completed', 'cust-indus-pharma', 'Indus Pharma', 'procurement@induspharma.pk', 'Karachi', 'prod-scale', 'Digital Parcel Scale', 'Hardware', '3', 120.00, 360.00),
	-- Deliberate 1NF violation: multiple products & quantities packed into single cells
	('demo-stockroom', 'ord-2026-03', 1, DATE '2026-03-19', 'completed', 'cust-clifton-mart', 'Clifton Mart', 'ops@cliftonmart.pk', 'Karachi', 'prod-printer, prod-labels', 'Thermal Printer, Barcode Labels (Roll 1000)', 'Hardware', '1, 8', 195.00, 339.00),
	('demo-stockroom', 'ord-2026-04', 1, DATE '2026-04-08', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-printer', 'Thermal Label Printer', 'Hardware', '3', 215.00, 645.00),
	('demo-stockroom', 'ord-2026-05', 1, DATE '2026-05-22', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-rfid-tags', 'UHF RFID Tags (Pack 500)', 'Consumables', '6', 65.00, 390.00),
	('demo-stockroom', 'ord-2026-06', 1, DATE '2026-06-11', 'completed', 'cust-rawalpindi-retail', 'Rawalpindi Retail Co', 'buying@rwp-retail.pk', 'Rawalpindi', 'prod-scanner', 'Wireless Barcode Scanner', 'Hardware', '5', 85.00, 425.00),
	('demo-stockroom', 'ord-2026-07', 1, DATE '2026-07-03', 'completed', 'cust-islamabad-depot', 'Islamabad Cold Depot', 'team@isbdepot.pk', 'Islamabad', 'prod-cold-sensor', 'Cold Chain LoRa Sensor', 'IoT Sensors', '8', 110.00, 880.00),
	('demo-stockroom', 'ord-2026-08', 1, DATE '2026-08-17', 'completed', 'cust-indus-pharma', 'Indus Pharma', 'procurement@induspharma.pk', 'Karachi', 'prod-cold-sensor', 'Cold Chain LoRa Sensor', 'IoT Sensors', '10', 110.00, 1100.00),
	-- Deliberate 1NF violation #2
	('demo-stockroom', 'ord-2026-09', 1, DATE '2026-09-09', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-scanner, prod-receipt', 'Wireless Barcode Scanner, Receipt Paper Rolls (50)', 'Hardware', '2, 4', 85.00, 310.00),
	('demo-stockroom', 'ord-2026-10', 1, DATE '2026-10-15', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-printer', 'Thermal Label Printer', 'Hardware', '4', 215.00, 860.00),
	('demo-stockroom', 'ord-2026-11', 1, DATE '2026-11-04', 'pending', 'cust-islamabad-depot', 'Islamabad Cold Depot', 'team@isbdepot.pk', 'Islamabad', 'prod-rfid-tags', 'UHF RFID Tags (Pack 500)', 'Consumables', '10', 65.00, 650.00),
	('demo-stockroom', 'ord-2026-12', 1, DATE '2026-11-28', 'cancelled', 'cust-rawalpindi-retail', 'Rawalpindi Retail Co', 'buying@rwp-retail.pk', 'Rawalpindi', 'prod-scale', 'Digital Parcel Scale', 'Hardware', '2', 120.00, 240.00)
) AS v
WHERE NOT EXISTS (
	SELECT 1 FROM staging.flat_sales WHERE org_id = 'demo-stockroom' LIMIT 1
);
