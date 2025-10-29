const express = require('express');
const mysql = require('mysql2/promise');
const axios = require('axios');
const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

require('dotenv').config();

// Middleware
app.use(express.json());
app.use(express.static('cache'));

// Database connection - using Railpack environment variables
let db;

const initializeDB = async () => {
  try {
    // ✅ Ensure DATABASE_URL exists
    if (!process.env.MYSQL_PUBLIC_URL) {
      throw new Error('DATABASE_URL is missing from environment variables');
    }

    console.log('Connecting to database...');
    db = await mysql.createConnection(process.env.MYSQL_PUBLIC_URL);

    // ✅ Create the countries table if it doesn’t exist
    await db.execute(`
      CREATE TABLE IF NOT EXISTS countries (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        capital VARCHAR(255),
        region VARCHAR(255),
        population BIGINT NOT NULL,
        currency_code VARCHAR(10),
        exchange_rate DECIMAL(15, 6),
        estimated_gdp DECIMAL(20, 2),
        flag_url TEXT,
        last_refreshed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    console.log('✅ Database connected and initialized');
    return db;
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
        // Don't throw error - allow app to start without DB for demo
        return false;
    }
};

// Helper functions
const getRandomMultiplier = () => Math.floor(Math.random() * 1001) + 1000;

const calculateGDP = (population, exchangeRate) => {
    if (!exchangeRate || exchangeRate === 0) return null;
    return (population * getRandomMultiplier()) / exchangeRate;
};

// Fetch exchange rates
const fetchExchangeRates = async () => {
    try {
        console.log('🔗 Fetching exchange rates...');
        const response = await axios.get('https://open.er-api.com/v6/latest/USD', {
            timeout: 10000
        });
        console.log('✅ Exchange rates fetched successfully');
        return response.data.rates;
    } catch (error) {
        throw new Error(`Exchange API failed: ${error.message}`);
    }
};

// Fetch countries data
const fetchCountries = async () => {
    try {
        console.log('🔗 Fetching countries data...');
        const response = await axios.get(
            'https://restcountries.com/v2/all?fields=name,capital,region,population,flag,currencies',
            { timeout: 10000 }
        );
        console.log('✅ Countries data fetched successfully');
        return response.data;
    } catch (error) {
        throw new Error(`Countries API failed: ${error.message}`);
    }
};

// Generate summary image
const generateSummaryImage = async () => {
    try {
        if (!db) {
            console.log('❌ Database not available for image generation');
            return;
        }

        const canvas = createCanvas(800, 600);
        const ctx = canvas.getContext('2d');

        // Get data for image
        const [countResult] = await db.execute('SELECT COUNT(*) as total FROM countries');
        const [topCountries] = await db.execute(
            'SELECT name, estimated_gdp FROM countries WHERE estimated_gdp IS NOT NULL ORDER BY estimated_gdp DESC LIMIT 5'
        );
        const [lastRefresh] = await db.execute(
            'SELECT last_refreshed_at FROM countries ORDER BY last_refreshed_at DESC LIMIT 1'
        );

        // Draw background
        ctx.fillStyle = '#f0f8ff';
        ctx.fillRect(0, 0, 800, 600);

        // Draw title
        ctx.fillStyle = '#2c3e50';
        ctx.font = 'bold 32px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('Country GDP Summary', 400, 60);

        // Draw total countries
        ctx.font = '24px Arial';
        ctx.fillText(`Total Countries: ${countResult[0].total}`, 400, 120);

        // Draw last refresh time
        ctx.font = '18px Arial';
        const refreshTime = lastRefresh[0] ? new Date(lastRefresh[0].last_refreshed_at).toLocaleString() : 'Never';
        ctx.fillText(`Last Updated: ${refreshTime}`, 400, 160);

        // Draw top countries title
        ctx.font = 'bold 24px Arial';
        ctx.fillText('Top 5 Countries by GDP', 400, 220);

        // Draw top countries list
        ctx.font = '18px Arial';
        ctx.textAlign = 'left';
        topCountries.forEach((country, index) => {
            const y = 270 + (index * 50);
            ctx.fillText(`${index + 1}. ${country.name}`, 100, y);
            
            if (country.estimated_gdp) {
                const gdp = country.estimated_gdp >= 1e12 
                    ? `$${(country.estimated_gdp / 1e12).toFixed(2)}T`
                    : country.estimated_gdp >= 1e9
                    ? `$${(country.estimated_gdp / 1e9).toFixed(2)}B`
                    : `$${(country.estimated_gdp / 1e6).toFixed(2)}M`;
                ctx.textAlign = 'right';
                ctx.fillText(gdp, 700, y);
                ctx.textAlign = 'left';
            }
        });

        // Save image
        const cacheDir = path.join(__dirname, 'cache');
        if (!fs.existsSync(cacheDir)) {
            fs.mkdirSync(cacheDir, { recursive: true });
        }
        
        const buffer = canvas.toBuffer('image/png');
        fs.writeFileSync(path.join(cacheDir, 'summary.png'), buffer);
        console.log('📊 Summary image generated successfully');
    } catch (error) {
        console.error('❌ Image generation failed:', error.message);
    }
};

// API Endpoints

// POST /countries/refresh - Refresh all countries data
app.post('/countries/refresh', async (req, res) => {
    try {
        if (!db) {
            return res.status(503).json({ error: 'Database not available' });
        }

        console.log('🔄 Starting countries refresh...');
        const [exchangeRates, countriesData] = await Promise.all([
            fetchExchangeRates(),
            fetchCountries()
        ]);

        let processed = 0;
        let errors = 0;

        for (const country of countriesData) {
            try {
                let currencyCode = null;
                let exchangeRate = null;

                // Get currency code (first one if multiple)
                if (country.currencies && country.currencies.length > 0 && country.currencies[0].code) {
                    currencyCode = country.currencies[0].code;
                    exchangeRate = exchangeRates[currencyCode] || null;
                }

                const estimated_gdp = calculateGDP(country.population, exchangeRate);

                await db.execute(`
                    INSERT INTO countries (name, capital, region, population, currency_code, exchange_rate, estimated_gdp, flag_url)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        capital = VALUES(capital),
                        region = VALUES(region),
                        population = VALUES(population),
                        currency_code = VALUES(currency_code),
                        exchange_rate = VALUES(exchange_rate),
                        estimated_gdp = VALUES(estimated_gdp),
                        flag_url = VALUES(flag_url),
                        last_refreshed_at = CURRENT_TIMESTAMP
                `, [
                    country.name,
                    country.capital || null,
                    country.region || null,
                    country.population,
                    currencyCode,
                    exchangeRate,
                    estimated_gdp,
                    country.flag
                ]);

                processed++;
            } catch (error) {
                console.error(`❌ Error processing ${country.name}:`, error.message);
                errors++;
            }
        }

        // Generate summary image
        await generateSummaryImage();

        res.json({
            message: `Successfully processed ${processed} countries${errors > 0 ? `, ${errors} errors` : ''}`,
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error('❌ Refresh error:', error);
        res.status(503).json({
            error: 'External data source unavailable',
            details: error.message
        });
    }
});

// GET /countries - Get all countries with filters
app.get('/countries', async (req, res) => {
    try {
        if (!db) {
            return res.status(503).json({ error: 'Database not available' });
        }

        let query = 'SELECT * FROM countries WHERE 1=1';
        const params = [];

        if (req.query.region) {
            query += ' AND region = ?';
            params.push(req.query.region);
        }

        if (req.query.currency) {
            query += ' AND currency_code = ?';
            params.push(req.query.currency);
        }

        // Sorting
        if (req.query.sort === 'gdp_desc') {
            query += ' ORDER BY estimated_gdp DESC';
        } else if (req.query.sort === 'gdp_asc') {
            query += ' ORDER BY estimated_gdp ASC';
        } else if (req.query.sort === 'population_desc') {
            query += ' ORDER BY population DESC';
        } else if (req.query.sort === 'population_asc') {
            query += ' ORDER BY population ASC';
        } else {
            query += ' ORDER BY name ASC';
        }

        const [countries] = await db.execute(query, params);
        res.json(countries);

    } catch (error) {
        console.error('❌ Get countries error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// GET /countries/:name - Get specific country
app.get('/countries/:name', async (req, res) => {
    try {
        if (!db) {
            return res.status(503).json({ error: 'Database not available' });
        }

        const [countries] = await db.execute(
            'SELECT * FROM countries WHERE LOWER(name) = LOWER(?)',
            [req.params.name]
        );

        if (countries.length === 0) {
            return res.status(404).json({ error: 'Country not found' });
        }

        res.json(countries[0]);
    } catch (error) {
        console.error('❌ Get country error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// DELETE /countries/:name - Delete country
app.delete('/countries/:name', async (req, res) => {
    try {
        if (!db) {
            return res.status(503).json({ error: 'Database not available' });
        }

        const [result] = await db.execute(
            'DELETE FROM countries WHERE LOWER(name) = LOWER(?)',
            [req.params.name]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Country not found' });
        }

        res.json({ message: 'Country deleted successfully' });
    } catch (error) {
        console.error('❌ Delete country error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// GET /status - Get API status
app.get('/status', async (req, res) => {
    try {
        if (!db) {
            return res.json({
                total_countries: 0,
                last_refreshed_at: null,
                database: 'unavailable'
            });
        }

        const [[countResult]] = await db.execute('SELECT COUNT(*) as total FROM countries');
        const [[lastRefresh]] = await db.execute(
            'SELECT last_refreshed_at FROM countries ORDER BY last_refreshed_at DESC LIMIT 1'
        );

        res.json({
            total_countries: countResult.total,
            last_refreshed_at: lastRefresh ? lastRefresh.last_refreshed_at : null,
            database: 'connected'
        });
    } catch (error) {
        console.error('❌ Status error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// GET /countries/image - Get summary image
app.get('/countries/image', (req, res) => {
    const imagePath = path.join(__dirname, 'cache', 'summary.png');
    
    if (!fs.existsSync(imagePath)) {
        return res.status(404).json({ error: 'Summary image not found' });
    }

    res.sendFile(imagePath);
});

// Health check
app.get('/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        timestamp: new Date().toISOString(),
        database: db ? 'Connected' : 'Disconnected',
        environment: process.env.NODE_ENV || 'development'
    });
});

// Root endpoint
app.get('/', (req, res) => {
    res.json({
        message: 'Country Currency & Exchange API',
        status: 'Running',
        database: db ? 'Connected' : 'Disconnected',
        endpoints: {
            'POST /countries/refresh': 'Refresh countries data',
            'GET /countries': 'Get all countries (with filters: region, currency, sort)',
            'GET /countries/:name': 'Get specific country',
            'DELETE /countries/:name': 'Delete country',
            'GET /status': 'Get API status',
            'GET /countries/image': 'Get summary image',
            'GET /health': 'Health check'
        },
        example_queries: {
            'Filter by region': '/countries?region=Africa',
            'Filter by currency': '/countries?currency=USD',
            'Sort by GDP': '/countries?sort=gdp_desc'
        }
    });
});

// Handle 404 errors
app.use((req, res) => {
    res.status(404).json({ 
        error: 'Endpoint not found',
        available_endpoints: [
            'GET /',
            'POST /countries/refresh',
            'GET /countries',
            'GET /countries/:name', 
            'DELETE /countries/:name',
            'GET /status',
            'GET /countries/image',
            'GET /health'
        ]
    });
});

// Global error handler
app.use((error, req, res, next) => {
    console.error('💥 Global error:', error);
    res.status(500).json({ 
        error: 'Internal server error',
        message: error.message 
    });
});

// Start server
const startServer = async () => {
    try {
        await initializeDB();
        app.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT}`);
            console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log(`📊 Database: ${db ? 'Connected' : 'Disconnected'}`);
            console.log('\n📋 Available endpoints:');
            console.log('   GET  / - API documentation');
            console.log('   POST /countries/refresh - Refresh data');
            console.log('   GET  /countries - Get all countries');
            console.log('   GET  /countries/:name - Get specific country');
            console.log('   DELETE /countries/:name - Delete country');
            console.log('   GET  /status - Get API status');
            console.log('   GET  /countries/image - Get summary image');
            console.log('   GET  /health - Health check\n');
        });
    } catch (error) {
        console.error('💥 Failed to start server:', error.message);
        // Start server even if DB fails for demo purposes
        app.listen(PORT, () => {
            console.log(`🚀 Server running on port ${PORT} (without database)`);
            console.log('⚠️  Database connection failed, but API will work for non-DB endpoints');
        });
    }
};

startServer();