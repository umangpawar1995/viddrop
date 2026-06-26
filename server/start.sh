#!/bin/bash

echo "🎬 VidDrop Setup"
echo "================"

# Check Python
if ! command -v python3 &> /dev/null; then
    echo "❌ Python3 not found. Please install Python 3.10+"
    exit 1
fi

# Check/install yt-dlp
if ! command -v yt-dlp &> /dev/null; then
    echo "📦 Installing yt-dlp..."
    brew install yt-dlp 2>/dev/null || pip3 install yt-dlp
fi

# Install Python deps
echo "📦 Installing Python dependencies..."
pip3 install -r requirements.txt -q

echo ""
echo "✅ Setup complete!"
echo "🚀 Starting VidDrop server on port 7755..."
echo "   Keep this terminal open while using the extension."
echo ""

python3 server.py
