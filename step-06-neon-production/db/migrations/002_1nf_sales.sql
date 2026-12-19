-- Step 05 Migration 002: First Normal Form (1NF)
-- Rule: Every cell holds one atomic value; no repeating groups (comma-separated items).
-- Violated in 001 by: staging.flat_sales.product_id, product_name, and quantity holding "A, B".

CREATE TABLE IF NOT EXISTS staging.sales_1nf (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL CHECK (line_no > 0),
	order_date DATE NOT NULL,
	order_status TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	customer_name TEXT NOT NULL,
	customer_email TEXT NOT NULL,
	customer_city TEXT NOT NULL,
	product_id TEXT NOT NULL,
	product_sku TEXT NOT NULL,
	product_name TEXT NOT NULL,
	category_id TEXT NOT NULL,
	category_name TEXT NOT NULL,
	quantity INTEGER NOT NULL CHECK (quantity > 0),
	unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
	catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
	PRIMARY KEY (org_id, order_id, line_no)
);

-- Copy already-atomic rows cleanly from staging.flat_sales, resolving updated canonical names/prices
INSERT INTO staging.sales_1nf (
	org_id, order_id, line_no, order_date, order_status,
	customer_id, customer_name, customer_email, customer_city,
	product_id, product_sku, product_name, category_id, category_name,
	quantity, unit_price, catalog_price
)
VALUES
	('demo-stockroom', 'ord-2025-01', 1, DATE '2025-12-10', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-scanner', 'SKU-HW-001', 'Wireless Barcode Scanner', 'cat-hardware', 'Hardware', 4, 85.00, 85.00),
	('demo-stockroom', 'ord-2025-01', 2, DATE '2025-12-10', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-printer', 'SKU-HW-002', 'Thermal Label Printer', 'cat-hardware', 'Hardware', 2, 195.00, 215.00),
	('demo-stockroom', 'ord-2026-01', 1, DATE '2026-01-14', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-labels', 'SKU-CON-001', 'Barcode Labels (Roll 1000)', 'cat-consumables', 'Consumables', 12, 18.00, 18.00),
	('demo-stockroom', 'ord-2026-02', 1, DATE '2026-02-05', 'completed', 'cust-indus-pharma', 'Indus Pharma', 'procurement@induspharma.pk', 'Karachi', 'prod-scale', 'SKU-HW-003', 'Digital Parcel Scale', 'cat-hardware', 'Hardware', 3, 120.00, 120.00),
	-- Split 1NF violation ord-2026-03 into two atomic order lines
	('demo-stockroom', 'ord-2026-03', 1, DATE '2026-03-19', 'completed', 'cust-clifton-mart', 'Clifton Mart', 'ops@cliftonmart.pk', 'Karachi', 'prod-printer', 'SKU-HW-002', 'Thermal Label Printer', 'cat-hardware', 'Hardware', 1, 195.00, 215.00),
	('demo-stockroom', 'ord-2026-03', 2, DATE '2026-03-19', 'completed', 'cust-clifton-mart', 'Clifton Mart', 'ops@cliftonmart.pk', 'Karachi', 'prod-labels', 'SKU-CON-001', 'Barcode Labels (Roll 1000)', 'cat-consumables', 'Consumables', 8, 18.00, 18.00),
	('demo-stockroom', 'ord-2026-04', 1, DATE '2026-04-08', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-printer', 'SKU-HW-002', 'Thermal Label Printer', 'cat-hardware', 'Hardware', 3, 215.00, 215.00),
	('demo-stockroom', 'ord-2026-05', 1, DATE '2026-05-22', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-rfid-tags', 'SKU-CON-002', 'UHF RFID Tags (Pack 500)', 'cat-consumables', 'Consumables', 6, 65.00, 65.00),
	('demo-stockroom', 'ord-2026-06', 1, DATE '2026-06-11', 'completed', 'cust-rawalpindi-retail', 'Rawalpindi Retail Co', 'buying@rwp-retail.pk', 'Rawalpindi', 'prod-scanner', 'SKU-HW-001', 'Wireless Barcode Scanner', 'cat-hardware', 'Hardware', 5, 85.00, 85.00),
	('demo-stockroom', 'ord-2026-07', 1, DATE '2026-07-03', 'completed', 'cust-islamabad-depot', 'Islamabad Cold Depot', 'team@isbdepot.pk', 'Islamabad', 'prod-cold-sensor', 'SKU-IOT-001', 'Cold Chain LoRa Sensor', 'cat-iot', 'IoT Sensors', 8, 110.00, 110.00),
	('demo-stockroom', 'ord-2026-08', 1, DATE '2026-08-17', 'completed', 'cust-indus-pharma', 'Indus Pharma', 'procurement@induspharma.pk', 'Karachi', 'prod-cold-sensor', 'SKU-IOT-001', 'Cold Chain LoRa Sensor', 'cat-iot', 'IoT Sensors', 10, 110.00, 110.00),
	-- Split 1NF violation ord-2026-09 into two atomic order lines
	('demo-stockroom', 'ord-2026-09', 1, DATE '2026-09-09', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-scanner', 'SKU-HW-001', 'Wireless Barcode Scanner', 'cat-hardware', 'Hardware', 2, 85.00, 85.00),
	('demo-stockroom', 'ord-2026-09', 2, DATE '2026-09-09', 'completed', 'cust-karachi-foods', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi South', 'prod-receipt', 'SKU-CON-003', 'Receipt Paper Rolls (50)', 'cat-consumables', 'Consumables', 4, 35.00, 35.00),
	('demo-stockroom', 'ord-2026-10', 1, DATE '2026-10-15', 'completed', 'cust-lahore-traders', 'Lahore Traders', 'supply@lahoretraders.pk', 'Lahore', 'prod-printer', 'SKU-HW-002', 'Thermal Label Printer', 'cat-hardware', 'Hardware', 4, 215.00, 215.00),
	('demo-stockroom', 'ord-2026-11', 1, DATE '2026-11-04', 'pending', 'cust-islamabad-depot', 'Islamabad Cold Depot', 'team@isbdepot.pk', 'Islamabad', 'prod-rfid-tags', 'SKU-CON-002', 'UHF RFID Tags (Pack 500)', 'cat-consumables', 'Consumables', 10, 65.00, 65.00),
	('demo-stockroom', 'ord-2026-12', 1, DATE '2026-11-28', 'cancelled', 'cust-rawalpindi-retail', 'Rawalpindi Retail Co', 'buying@rwp-retail.pk', 'Rawalpindi', 'prod-scale', 'SKU-HW-003', 'Digital Parcel Scale', 'cat-hardware', 'Hardware', 2, 120.00, 120.00)
ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
