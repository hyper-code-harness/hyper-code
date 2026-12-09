export default {
    type: 'number',
    default: 0.005,
    title: 'Brave cost per request, USD',
    description: 'Price of one billed Brave Search API request (answered with HTTP 2xx); braveUsage.totals and the Brave page multiply billed requests by it to estimate spend.',
};
