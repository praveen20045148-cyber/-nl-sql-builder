-- Run this in your Supabase SQL Editor
-- Go to: https://supabase.com → Your Project → SQL Editor

-- Create tables
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100),
  category VARCHAR(50),
  price DECIMAL(10,2),
  stock INT
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  product_id INT REFERENCES products(id),
  quantity INT,
  order_date DATE,
  customer_name VARCHAR(100)
);

-- Insert sample data
INSERT INTO products (name, category, price, stock) VALUES
('Laptop', 'Electronics', 999.99, 50),
('Phone', 'Electronics', 499.99, 100),
('Desk Chair', 'Furniture', 199.99, 30),
('Notebook', 'Stationery', 4.99, 500),
('Headphones', 'Electronics', 79.99, 75),
('Monitor', 'Electronics', 349.99, 40),
('Keyboard', 'Electronics', 89.99, 60),
('Coffee Mug', 'Kitchen', 14.99, 200),
('Backpack', 'Accessories', 59.99, 80),
('Pen Set', 'Stationery', 9.99, 300);

INSERT INTO orders (product_id, quantity, order_date, customer_name) VALUES
(1, 2, '2024-01-10', 'Alice'),
(2, 5, '2024-01-11', 'Bob'),
(3, 1, '2024-01-11', 'Charlie'),
(1, 1, '2024-01-12', 'Alice'),
(4, 10, '2024-01-12', 'David'),
(5, 3, '2024-01-13', 'Eve'),
(6, 1, '2024-01-13', 'Bob'),
(7, 2, '2024-01-14', 'Frank'),
(2, 1, '2024-01-14', 'Alice'),
(8, 4, '2024-01-15', 'Grace');

-- Verify data
SELECT * FROM products;
SELECT * FROM orders;
